import { getLoggingConfig } from '../hooks/useLoggingConfig.ts';
import type { LogLevel, LogType } from '../types/types.ts';

const START_TIME = new Date().getTime();
/**
 * The purpose of this function is to wrap the console.log logger so that we can still utilize the stacktrace shown on the right-side of the chrome devtools
 * all while getting the correct log level and type
 */
function Logger(logType?: LogType): {
  info: (msg: string) => void;
  warn: (msg: string) => void;
  error: (msg: string) => void;
} {
  const logLevel = shouldLog(logType);
  let info: (msg: string) => void = () => {
    // do nothing
  };
  let warn: (msg: string) => void = () => {
    // do nothing
  };
  let error: (msg: string) => void = () => {
    // do nothing
  };

  switch (logLevel) {
    case 'INFO':
      info = window.console.log.bind(
        window.console,
        `${logLevel.padEnd(8)} ${(logType || '').padEnd(8)} ${new Date().toISOString().split('T')[1]}(${new Date().getTime() - START_TIME}ms)   %s`
      );
    // eslint-disable-next-line no-fallthrough
    case 'WARN':
      warn = window.console.warn.bind(
        window.console,
        `${logLevel.padEnd(8)} ${(logType || '').padEnd(8)} ${new Date().toISOString().split('T')[1]}   %s`
      );
    // eslint-disable-next-line no-fallthrough
    case 'ERROR':
      error = window.console.error.bind(
        window.console,
        `${logLevel.padEnd(8)} ${(logType || '').padEnd(8)} ${new Date().toISOString().split('T')[1]}   %s`
      );
    // No level, where logging is off for this type: each of the three does nothing
    // eslint-disable-next-line no-fallthrough
    default:
    // do nothing
  }
  return { info, warn, error };
}

function shouldLog(logType?: LogType): LogLevel | undefined {
  const config = getLoggingConfig();
  if (
    process.env.NODE_ENV === 'development' &&
    (logType === undefined || config.enabled_types.includes(logType))
  ) {
    return config.level;
  }
  return undefined;
}

export const RendererLogger = () => Logger('RENDER');
export const ApiLogger = () => Logger('API');
export const GeneralLogger = () => Logger('GENERAL');
