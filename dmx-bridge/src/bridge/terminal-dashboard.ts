export interface DashboardState {
  startedAt?: number;
  oscHost?: string;
  oscPort?: number;
  universeName?: string;
  driver?: string;
  device?: string;
  serial?: string;
  fps?: number | string;
  channels?: number | string;
  status?: string;
  fixtureLines?: string[];
  lastAddress?: string;
  lastArgs?: string;
  lastDMX?: string;
}

export class TerminalDashboard {
  private lines: string[] = [];
  private state: DashboardState = {};
  private commandHandler: ((command: string) => void) | null = null;
  private renderTimer: NodeJS.Timeout | null = null;

  constructor(private readonly enabled: boolean) {
    this.render = this.render.bind(this);
  }

  start(initialState: DashboardState, commandHandler: (command: string) => void) {
    this.state = { ...initialState };
    this.commandHandler = commandHandler;

    if (!this.enabled) {
      return;
    }

    process.stdin.setEncoding('utf8');
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();
    process.stdin.on('data', (data) => {
      const key = data.toString();
      if (key === '\u0003') {
        this.commandHandler?.('quit');
        return;
      }

      const commands: Record<string, string> = {
        q: 'quit',
        r: 'restart',
        i: 'ready',
        b: 'blackout',
        h: 'help',
      };
      const command = commands[key.toLowerCase()];
      if (command) {
        this.commandHandler?.(command);
      }
    });

    this.renderTimer = setInterval(this.render, 500);
    this.render();
  }

  stop() {
    if (this.renderTimer) {
      clearInterval(this.renderTimer);
    }
    if (this.enabled && process.stdin.isTTY) {
      process.stdin.setRawMode(false);
    }
    if (this.enabled) {
      process.stdout.write('\x1b[?25h\x1b[2J\x1b[H');
    }
  }

  update(patch: Partial<DashboardState>) {
    this.state = { ...this.state, ...patch };
    this.render();
  }

  log(message: string) {
    const timestamp = new Date().toLocaleTimeString();
    this.lines.push(`${timestamp} ${message}`);
    this.lines = this.lines.slice(-8);
    if (!this.enabled) {
      console.log(message);
      return;
    }
    this.render();
  }

  error(message: string) {
    this.log(`ERROR: ${message}`);
  }

  render() {
    if (!this.enabled) {
      return;
    }

    const uptime = Math.floor((Date.now() - (this.state.startedAt || Date.now())) / 1000);
    const fixtureLines = this.state.fixtureLines && this.state.fixtureLines.length
      ? this.state.fixtureLines
      : ['No fixture activity yet'];
    const lines = [
      'POLY OSC -> DMX bridge',
      '======================',
      `OSC:      ${this.state.oscHost}:${this.state.oscPort}`,
      `DMX:      universe "${this.state.universeName}" / driver "${this.state.driver}"`,
      `Device:   ${this.state.device || this.state.serial || 'n/a'}`,
      `FPS:      ${this.state.fps || 'n/a'}     Channels: ${this.state.channels || 'n/a'}`,
      `Status:   ${this.state.status || 'starting'}     Uptime: ${uptime}s`,
      '',
      'Fixtures:',
      ...fixtureLines,
      '',
      'Commands: [i] ready pulsing white 1%  [b] blackout  [r] restart DMX  [q] quit  [h] help',
      '',
      `Last OSC: ${this.state.lastAddress || '-'} ${this.state.lastArgs || ''}`,
      `Last DMX: ${this.state.lastDMX || '-'}`,
      '',
      'Log:',
      ...this.lines,
    ];

    process.stdout.write(`\x1b[?25l\x1b[2J\x1b[H${lines.join('\n')}\n`);
  }
}
