import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const requirePlugin = createRequire(import.meta.url);
const configDir = path.dirname(fileURLToPath(import.meta.url));

interface KarmaConfig {
  LOG_INFO: string;
  set(options: Record<string, unknown>): void;
}

export default function configureKarma(config: KarmaConfig): void {
  config.set({
    basePath: '',
    frameworks: ['jasmine', '@angular-devkit/build-angular'],
    plugins: [
      requirePlugin('karma-jasmine'),
      requirePlugin('karma-chrome-launcher'),
      requirePlugin('karma-jasmine-html-reporter'),
      requirePlugin('karma-coverage'),
      requirePlugin('@angular-devkit/build-angular/plugins/karma'),
    ],
    client: {
      jasmine: {},
      clearContext: false,
    },
    jasmineHtmlReporter: {
      suppressAll: true,
    },
    coverageReporter: {
      dir: path.join(configDir, './coverage/generative'),
      subdir: '.',
      reporters: [
        { type: 'html' },
        { type: 'text-summary' },
      ],
    },
    reporters: ['progress', 'kjhtml'],
    port: 9876,
    colors: true,
    logLevel: config.LOG_INFO,
    autoWatch: true,
    browsers: ['Chrome'],
    singleRun: false,
    restartOnFileChange: true,
  });
}
