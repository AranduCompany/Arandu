import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';
export default defineConfig({ ...base, testDir: './tests/browser', testIgnore: [], testMatch: 'finance-grace-scenario.spec.js' });
