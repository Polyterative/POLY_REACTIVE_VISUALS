PKG_CONFIG ?= pkg-config
CC ?= cc
CFLAGS += -Wall -Wextra -O2 $(shell $(PKG_CONFIG) --cflags libftdi1)
LDLIBS += $(shell $(PKG_CONFIG) --libs libftdi1)

.PHONY: all clean

all: open-dmx-ftdi

open-dmx-ftdi: open-dmx-ftdi.c
	$(CC) $(CFLAGS) $< -o $@ $(LDLIBS)

clean:
	rm -f open-dmx-ftdi
