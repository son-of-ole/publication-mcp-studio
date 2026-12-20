export function responsiveImage(src?: string) {
  return src &&
    /^\/__publication-(?:local\/media|assets)\/[\w-]+\/[\w.-]+\.(?:png|jpg|jpeg|webp|avif)$/i.test(src)
    ? [400, 800, 1200, 1600].map((width) => `${src}?width=${width} ${width}w`).join(', ')
    : undefined
}
