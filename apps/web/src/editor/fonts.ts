// The fonts that come with Darsh: the very files that the print export uses, so that both draw the same shapes.
// The browser only fetches a file when something is drawn with it.
const files = import.meta.glob<string>('../../../../packages/print/fonts/*.ttf', {
  query: '?url',
  import: 'default',
  eager: true,
});

if (typeof document !== 'undefined')
  for (const [path, url] of Object.entries(files)) {
    const [, name, weight] = path.match(/([^/]+)-(Regular|Bold)\.ttf$/)!;
    // NotoSansOlChiki is the file of "Noto Sans Ol Chiki".
    const family = name.replace(/(?<=[a-z])(?=[A-Z])/g, ' ');
    document.fonts.add(
      new FontFace(family, `url(${url})`, { weight: weight === 'Bold' ? '700' : '400', display: 'swap' } as FontFaceDescriptors),
    ); // prettier-ignore
  }
