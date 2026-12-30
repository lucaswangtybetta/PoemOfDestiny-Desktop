// Only these two same-origin assets are served by the reader. Never accept a filename from a client.
export const welcomeMedia = {
  video: '/api/welcome/astalia.mp4',
  lyrics: '/api/welcome/astalia.vtt',
} as const;

export type WelcomeMediaPath = typeof welcomeMedia[keyof typeof welcomeMedia];

export function isWelcomeMedia(pathname: string): pathname is WelcomeMediaPath {
  return pathname === welcomeMedia.video || pathname === welcomeMedia.lyrics;
}
