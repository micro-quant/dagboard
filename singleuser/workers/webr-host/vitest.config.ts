// The workspace's Vitest config, with the libraries' pinned releases fetched first, whose R
// libraries the tests read (@microquant/pyodide-host/fetch-libraries).
import shared from '@microquant/workspace/vitest.config.mjs';
import { defineConfig, mergeConfig } from 'vitest/config';

export default mergeConfig(shared, defineConfig({ test: { globalSetup: ['@microquant/pyodide-host/fetch-libraries'] } }));
