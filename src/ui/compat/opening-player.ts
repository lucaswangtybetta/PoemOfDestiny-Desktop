// This function is serialized into the opening frame too. The player is often
// loaded via jQuery after the frame has loaded. Pausing it from the host would
// already have started a download and left the player's spinning flag set.
export function deferOpeningMusic(code: string) {
  if (!code.includes('vinyl-toggle')) return code;
  const start = code.search(/\b__name:\s*['"]VinylPlayer['"]/);
  if (start < 0) return code;
  const next = code.indexOf('__name:', start + 1);
  const end = next < 0 ? code.length : next;
  const player = code.slice(start, end);

  // Capture the compiled component's own refs and handlers, whose names vary
  // between builds. Leave unfamiliar players untouched rather than half-patched.
  const mount = /(\bonMounted\)\(\(\)=>\{document\.addEventListener\(['"]pointerdown['"],[\w$]+,!0\)),[\w$]+\(\),[\w$]+\??\.play\(\),([\w$]+\.value)=!0(?=\}\))/.exec(player);
  const folded = /['"]vinyl-float['"],\{collapsed:([\w$]+\.value)/.exec(player);
  const disc = /(class:['"]vinyl-toggle['"],title:)(['"][^'"]*['"])(,[^{}]{0,250}?\bonClick:)([\w$]+)(?=[,}])/.exec(player);
  const play = /class:['"]ctrl-btn play-btn['"],[^{}]{0,150}?\bonClick:([\w$]+)(?=[,}])/.exec(player);
  if (!mount || !folded || !disc || !play) return code;

  // The original expand handler ignores drags. Only start a paused player
  // after a successful expansion, synchronously inside the user's click.
  const playing = mount[2];
  const click = '()=>{' + disc[4] + '();if(!' + folded[1] + '&&!' + playing + ')' + play[1] + '()}';
  const button = disc[1] + playing + '?' + disc[2] + ':"播放音乐并展开留声机"' + disc[3] + click;
  return code.slice(0, start) + player.replace(mount[0], () => mount[1]).replace(disc[0], () => button) + code.slice(end);
}
