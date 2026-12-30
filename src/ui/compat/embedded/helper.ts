import { installToolFrames } from '../../reader/tool-frames/theme';
import { installPrimeFrame } from '../prime/frame';
import { mountPreset } from '../../reader/welcome/preset-mount';
import { variableMode } from '../../reader/preset-variables';
import css from '../../reader/welcome/preset-step.css?raw';
import { receivePalette } from './palette';

receivePalette();
Object.assign(window, {
  __podStartPrime(scriptId: string, widgetId: string) {
    const theme = installToolFrames(document.documentElement);
    installPrimeFrame(scriptId, widgetId, mountPreset, variableMode, css, theme);
  },
});
