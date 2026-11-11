// The workspace's Vitest config, with time for the tests that build the site and start its servers,
// and the libraries' pinned releases fetched first, which hold the samples the tests read
// (@microquant/pyodide-host/fetch-libraries).
import config from '@microquant/workspace/vitest.config.mjs';
import { defineConfig, mergeConfig } from 'vitest/config';

export default mergeConfig(config, defineConfig({ test: { testTimeout: 30_000, globalSetup: ['@microquant/pyodide-host/fetch-libraries'] } }));
