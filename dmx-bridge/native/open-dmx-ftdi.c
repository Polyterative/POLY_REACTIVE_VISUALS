#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/time.h>
#include <unistd.h>

#include <ftdi.h>

#define FTDI_VID 0x0403
#define FTDI_PID 0x6001
#define DMX_CHANNELS 512
#define DMX_BREAK_US 110
#define DMX_MAB_US 16
#define DMX_LATE_WARN_US 8000

static volatile sig_atomic_t keep_running = 1;

static void apply_stdin_command(char *line, unsigned char *frame);

static void on_signal(int signal_number) {
  (void)signal_number;
  keep_running = 0;
}

static long now_ms(void) {
  struct timeval tv;
  gettimeofday(&tv, NULL);
  return (tv.tv_sec * 1000L) + (tv.tv_usec / 1000L);
}

static int clamp_byte(int value) {
  if (value < 0) return 0;
  if (value > 255) return 255;
  return value;
}

static void usage(const char *program) {
  fprintf(stderr,
          "Usage:\n"
          "  %s --list\n"
          "  %s --serial SERIAL [--stdin] [--start N --end N --value 0-255] [--set CH=VALUE ...] [--seconds N] [--fps N] [--channels N]\n",
          program, program);
}

static int parse_set_arg(const char *arg, int *channel, int *value) {
  char *equals = strchr(arg, '=');
  if (!equals) {
    return 0;
  }

  char channel_text[16] = {0};
  size_t channel_len = (size_t)(equals - arg);
  if (channel_len == 0 || channel_len >= sizeof(channel_text)) {
    return 0;
  }

  memcpy(channel_text, arg, channel_len);
  *channel = atoi(channel_text);
  *value = clamp_byte(atoi(equals + 1));
  return *channel >= 1 && *channel <= DMX_CHANNELS;
}

static int list_devices(void) {
  struct ftdi_context *ftdi = ftdi_new();
  if (!ftdi) {
    fprintf(stderr, "Failed to allocate FTDI context\n");
    return 1;
  }

  struct ftdi_device_list *list = NULL;
  int count = ftdi_usb_find_all(ftdi, &list, FTDI_VID, FTDI_PID);
  if (count < 0) {
    fprintf(stderr, "ftdi_usb_find_all failed: %s\n", ftdi_get_error_string(ftdi));
    ftdi_free(ftdi);
    return 1;
  }

  printf("Found %d FTDI device(s) matching %04x:%04x\n", count, FTDI_VID, FTDI_PID);
  for (struct ftdi_device_list *item = list; item != NULL; item = item->next) {
    char manufacturer[128] = {0};
    char description[128] = {0};
    char serial[128] = {0};
    if (ftdi_usb_get_strings(ftdi, item->dev, manufacturer, sizeof(manufacturer),
                             description, sizeof(description), serial, sizeof(serial)) == 0) {
      printf("manufacturer=\"%s\" product=\"%s\" serial=\"%s\"\n", manufacturer, description, serial);
    }
  }

  ftdi_list_free(&list);
  ftdi_free(ftdi);
  return 0;
}

static int setup_ftdi(struct ftdi_context *ftdi, const char *serial) {
  if (ftdi_set_interface(ftdi, INTERFACE_A) < 0) {
    fprintf(stderr, "ftdi_set_interface failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }

  if (ftdi_usb_open_desc(ftdi, FTDI_VID, FTDI_PID, NULL, serial) < 0) {
    fprintf(stderr, "ftdi_usb_open_desc failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }

  if (ftdi_usb_reset(ftdi) < 0) {
    fprintf(stderr, "ftdi_usb_reset failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }

  if (ftdi_set_line_property(ftdi, BITS_8, STOP_BIT_2, NONE) < 0) {
    fprintf(stderr, "ftdi_set_line_property failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }

  if (ftdi_set_baudrate(ftdi, 250000) < 0) {
    fprintf(stderr, "ftdi_set_baudrate failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }

  if (ftdi_setflowctrl(ftdi, SIO_DISABLE_FLOW_CTRL) < 0) {
    fprintf(stderr, "ftdi_setflowctrl failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }

  if (ftdi_set_latency_timer(ftdi, 1) < 0) {
    fprintf(stderr, "ftdi_set_latency_timer failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }

  if (ftdi_usb_purge_buffers(ftdi) < 0) {
    fprintf(stderr, "ftdi_usb_purge_buffers failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }

  if (ftdi_setrts(ftdi, 0) < 0) {
    fprintf(stderr, "ftdi_setrts failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }

  return 1;
}

static int send_frame(struct ftdi_context *ftdi, unsigned char *frame, int frame_size) {
  if (ftdi_set_line_property2(ftdi, BITS_8, STOP_BIT_2, NONE, BREAK_ON) < 0) {
    fprintf(stderr, "BREAK_ON failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }
  usleep(DMX_BREAK_US);

  if (ftdi_set_line_property2(ftdi, BITS_8, STOP_BIT_2, NONE, BREAK_OFF) < 0) {
    fprintf(stderr, "BREAK_OFF failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }
  usleep(DMX_MAB_US);

  int written = ftdi_write_data(ftdi, frame, frame_size);
  if (written < 0) {
    fprintf(stderr, "ftdi_write_data failed: %s\n", ftdi_get_error_string(ftdi));
    return 0;
  }
  if (written != frame_size) {
    fprintf(stderr, "Short DMX write: wrote %d of %d bytes\n", written, frame_size);
    return 0;
  }

  return 1;
}

static int read_stdin_commands(unsigned char *frame, int wait_us, int *has_frame_data) {
  fd_set read_fds;
  FD_ZERO(&read_fds);
  FD_SET(STDIN_FILENO, &read_fds);
  struct timeval timeout;
  timeout.tv_sec = wait_us / 1000000;
  timeout.tv_usec = wait_us % 1000000;

  int ready = select(STDIN_FILENO + 1, &read_fds, NULL, NULL, &timeout);
  if (ready < 0) {
    if (errno != EINTR) {
      fprintf(stderr, "select failed: %s\n", strerror(errno));
    }
    return ready;
  }

  if (ready == 0 || !FD_ISSET(STDIN_FILENO, &read_fds)) {
    return 0;
  }

  char line[128];
  do {
    if (fgets(line, sizeof(line), stdin) == NULL) {
      keep_running = 0;
      return -1;
    }
    apply_stdin_command(line, frame);
    *has_frame_data = 1;

    struct timeval zero_timeout = {0, 0};
    FD_ZERO(&read_fds);
    FD_SET(STDIN_FILENO, &read_fds);
    ready = select(STDIN_FILENO + 1, &read_fds, NULL, NULL, &zero_timeout);
  } while (keep_running && ready > 0 && FD_ISSET(STDIN_FILENO, &read_fds));

  return 1;
}

static void apply_stdin_command(char *line, unsigned char *frame) {
  char command[32] = {0};
  int a = 0;
  int b = 0;
  int c = 0;

  if (sscanf(line, "%31s %d %d %d", command, &a, &b, &c) < 1) {
    return;
  }

  if (strcmp(command, "set") == 0) {
    if (a >= 1 && a <= DMX_CHANNELS) {
      frame[a] = (unsigned char)clamp_byte(b);
      printf("set %d %d\n", a, frame[a]);
      fflush(stdout);
    }
  } else if (strcmp(command, "range") == 0) {
    if (a >= 1 && b <= DMX_CHANNELS && a <= b) {
      int value = clamp_byte(c);
      for (int channel = a; channel <= b; channel++) {
        frame[channel] = (unsigned char)value;
      }
      printf("range %d %d %d\n", a, b, value);
      fflush(stdout);
    }
  } else if (strcmp(command, "setmany") == 0) {
    char *cursor = line + strlen(command);
    int applied = 0;
    while (*cursor != '\0') {
      while (*cursor == ' ' || *cursor == '\t' || *cursor == '\n') {
        cursor++;
      }
      if (*cursor == '\0') {
        break;
      }

      char *end = NULL;
      long channel = strtol(cursor, &end, 10);
      if (end == cursor) {
        break;
      }
      cursor = end;

      long value = strtol(cursor, &end, 10);
      if (end == cursor) {
        break;
      }
      cursor = end;

      if (channel >= 1 && channel <= DMX_CHANNELS) {
        frame[channel] = (unsigned char)clamp_byte((int)value);
        applied++;
      }
    }

    printf("setmany %d\n", applied);
    fflush(stdout);
  } else if (strcmp(command, "blackout") == 0) {
    memset(frame, 0, DMX_CHANNELS + 1);
    printf("blackout\n");
    fflush(stdout);
  }
}

int main(int argc, char **argv) {
  const char *serial = NULL;
  int start_channel = 1;
  int end_channel = 512;
  int value = 0;
  int seconds = 10;
  int fps = 30;
  int channels = 512;
  int explicit_sets = 0;
  int stdin_mode = 0;
  unsigned char frame[DMX_CHANNELS + 1];
  memset(frame, 0, sizeof(frame));

  for (int i = 1; i < argc; i++) {
    if (strcmp(argv[i], "--list") == 0) {
      return list_devices();
    } else if (strcmp(argv[i], "--stdin") == 0) {
      stdin_mode = 1;
    } else if (strcmp(argv[i], "--serial") == 0 && i + 1 < argc) {
      serial = argv[++i];
    } else if (strcmp(argv[i], "--start") == 0 && i + 1 < argc) {
      start_channel = atoi(argv[++i]);
    } else if (strcmp(argv[i], "--end") == 0 && i + 1 < argc) {
      end_channel = atoi(argv[++i]);
    } else if (strcmp(argv[i], "--value") == 0 && i + 1 < argc) {
      value = clamp_byte(atoi(argv[++i]));
    } else if (strcmp(argv[i], "--seconds") == 0 && i + 1 < argc) {
      seconds = atoi(argv[++i]);
    } else if (strcmp(argv[i], "--fps") == 0 && i + 1 < argc) {
      fps = atoi(argv[++i]);
    } else if (strcmp(argv[i], "--channels") == 0 && i + 1 < argc) {
      channels = atoi(argv[++i]);
    } else if (strcmp(argv[i], "--set") == 0 && i + 1 < argc) {
      int set_channel = 0;
      int set_value = 0;
      if (!parse_set_arg(argv[++i], &set_channel, &set_value)) {
        fprintf(stderr, "Invalid --set argument. Expected CH=VALUE, got: %s\n", argv[i]);
        return 2;
      }
      frame[set_channel] = (unsigned char)set_value;
      explicit_sets = 1;
    } else {
      usage(argv[0]);
      return 2;
    }
  }

  if (!serial || channels < 1 || channels > DMX_CHANNELS || start_channel < 1 ||
      end_channel > DMX_CHANNELS || start_channel > end_channel || fps < 1 || seconds < 1) {
    usage(argv[0]);
    return 2;
  }

  signal(SIGINT, on_signal);
  signal(SIGTERM, on_signal);

  struct ftdi_context *ftdi = ftdi_new();
  if (!ftdi) {
    fprintf(stderr, "Failed to allocate FTDI context\n");
    return 1;
  }

  if (!setup_ftdi(ftdi, serial)) {
    ftdi_usb_close(ftdi);
    ftdi_free(ftdi);
    return 1;
  }

  if (!explicit_sets) {
    for (int channel = start_channel; channel <= end_channel; channel++) {
      frame[channel] = (unsigned char)value;
    }
  }

  int frame_size = channels + 1;
  int frame_time_us = 1000000 / fps;
  long end_time = now_ms() + (seconds * 1000L);
  int has_frame_data = !stdin_mode;
  unsigned long frame_count = 0;

  if (stdin_mode) {
    printf("Open DMX FTDI serial=%s channels=%d fps=%d stdin=true\n", serial, channels, fps);
  } else if (explicit_sets) {
    printf("Open DMX FTDI serial=%s channels=%d fps=%d explicit scene seconds=%d\n",
           serial, channels, fps, seconds);
  } else {
    printf("Open DMX FTDI serial=%s channels=%d fps=%d range=%d-%d value=%d seconds=%d\n",
           serial, channels, fps, start_channel, end_channel, value, seconds);
  }

  while (keep_running && (stdin_mode || now_ms() < end_time)) {
    if (stdin_mode && !has_frame_data) {
      read_stdin_commands(frame, frame_time_us, &has_frame_data);
      continue;
    }

    if (stdin_mode) {
      read_stdin_commands(frame, 0, &has_frame_data);
    }

    long before = now_ms();
    if (!send_frame(ftdi, frame, frame_size)) {
      ftdi_usb_close(ftdi);
      ftdi_free(ftdi);
      return 1;
    }
    frame_count++;

    if (stdin_mode) {
      long elapsed_us = (now_ms() - before) * 1000L;
      if (elapsed_us > frame_time_us + DMX_LATE_WARN_US) {
        fprintf(stderr, "DMX frame late: frame=%lu elapsed_us=%ld target_us=%d\n", frame_count, elapsed_us, frame_time_us);
      }
      while (keep_running) {
        elapsed_us = (now_ms() - before) * 1000L;
        if (elapsed_us >= frame_time_us) {
          break;
        }

        read_stdin_commands(frame, frame_time_us - (int)elapsed_us, &has_frame_data);
      }
    } else {
      long elapsed_us = (now_ms() - before) * 1000L;
      if (elapsed_us > frame_time_us + DMX_LATE_WARN_US) {
        fprintf(stderr, "DMX frame late: frame=%lu elapsed_us=%ld target_us=%d\n", frame_count, elapsed_us, frame_time_us);
      }
      if (elapsed_us < frame_time_us) {
        usleep((useconds_t)(frame_time_us - elapsed_us));
      }
    }
  }

  ftdi_usb_close(ftdi);
  ftdi_free(ftdi);
  return 0;
}
