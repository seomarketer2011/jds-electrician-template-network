// Local stand-in for @repo/spintax-preview, which was left behind when this
// template was extracted from its monorepo. The package is not a dependency,
// so Rollup could not resolve it and every build failed. It only ever picked
// one image from a list by index.
export function SpintaxImagePreview({ spintaxItem, previewItemIndex = 0 }) {
  if (!Array.isArray(spintaxItem) || spintaxItem.length === 0) return undefined;
  const i = Number.isInteger(previewItemIndex) ? previewItemIndex : 0;
  return spintaxItem[Math.abs(i) % spintaxItem.length];
}
