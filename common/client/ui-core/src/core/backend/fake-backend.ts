import type { Backend } from '@microquant/api-core';

/** The methods a test supplies, port by port. */
export type FakePorts = { [P in keyof Backend]?: Partial<Backend[P]> };

/**
 * A backend for tests, with the methods the test supplies. Every other method throws "not faked",
 * naming itself, when it is called. An optional port, or an optional method, such as the storage
 * port's folder methods, is there only when the test supplies it.
 */
export function fakeBackend(ports: FakePorts = {}): Backend {
  return {
    ...(ports.bundles && { bundles: fakePort('bundles', ports.bundles) }),
    ...(ports.snapshots && {
      snapshots: fakePort('snapshots', ports.snapshots),
    }),
    ...(ports.storage && {
      storage: fakePort('storage', ports.storage, [
        'chooseFolder',
        'folderHistory',
        'allowFolder',
        'useBrowser',
        'upgradeFolder',
        'sync',
        'confirmSync',
        'keepSync',
        'undoSync',
        'share',
        'drives',
        'driveSignedIn',
        'signInDrive',
        'driveFolders',
        'useDriveFolder',
        'signOutDrive',
        'repoHosts',
        'gitServers',
        'useRepo',
        'onChange',
      ]),
    }),
    ...(ports.assistantKey && {
      assistantKey: fakePort('assistantKey', ports.assistantKey),
    }),
    ...(ports.aiCalls && {
      aiCalls: fakePort('aiCalls', ports.aiCalls),
    }),
    ...(ports.savedChats && {
      savedChats: fakePort('savedChats', ports.savedChats),
    }),
    ...(ports.hostTokens && {
      hostTokens: fakePort('hostTokens', ports.hostTokens, [
        'signIns',
        'signIn',
        'repoStatus',
        'setRepo',
        'clearRepo',
      ]),
    }),
    ...(ports.codeImport && {
      codeImport: fakePort('codeImport', ports.codeImport, [
        'limits',
        'convertRepo',
        'discard',
      ]),
    }),
    ...(ports.codeReview && {
      codeReview: fakePort('codeReview', ports.codeReview),
    }),
    ...(ports.sources && {
      sources: fakePort('sources', ports.sources, [
        'pickFolder',
        'drives',
        'readDrive',
        'pickDrive',
      ]),
    }),
    ...(ports.workspaceSources && {
      workspaceSources: fakePort('workspaceSources', ports.workspaceSources, [
        'pickFolder',
        'allowFolder',
        'libraryNote',
        'neededLibraries',
        'gitVersions',
        'reviewGitVersion',
        'trustGitVersion',
        'checkLibraryUpdate',
        'applyLibraryUpdate',
        'lockHistory',
        'rollBackLock',
        'usage',
        'environment',
        'checkEnvironment',
        'applyEnvironment',
        'gitServers',
      ]),
    }),
    ...(ports.widgets && {
      widgets: fakePort('widgets', ports.widgets, ['sources', 'publishers']),
    }),
    dagCompute: fakePort('dagCompute', ports.dagCompute),
    functionCatalog: fakePort('functionCatalog', ports.functionCatalog),
    dagboardRepository: fakePort(
      'dagboardRepository',
      ports.dagboardRepository
    ),
    settingsRepository: fakePort(
      'settingsRepository',
      ports.settingsRepository
    ),
    assistant: fakePort('assistant', ports.assistant, ['credits', 'accountCredits']),
    runtimeCatalog: fakePort('runtimeCatalog', ports.runtimeCatalog),
  };
}

function fakePort<T extends object>(
  name: string,
  methods: Partial<T> = {},
  optional: (keyof T & string)[] = []
): T {
  return new Proxy(methods as T, {
    get: (target, method, receiver) => {
      if (
        typeof method === 'symbol' ||
        method in target ||
        optional.includes(method as keyof T & string)
      ) {
        return Reflect.get(target, method, receiver);
      }
      return () => {
        throw new Error(`${name}.${method} is not faked`);
      };
    },
  });
}
