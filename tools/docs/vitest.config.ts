import preset from '@la-pince/config/vitest';
import { defineConfig, mergeConfig } from 'vitest/config';

export default mergeConfig(preset, defineConfig({ test: { coverage: { thresholds: { 100: true } } } }));
