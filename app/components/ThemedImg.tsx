import React from 'react';

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';

type Props = Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet'> & {
  /** File stem in /public/media, e.g. "hero" → hero.webp (dark) and hero-light.webp (light). */
  name: string;
  /** Also serve a 960px-wide variant ("hero-960.webp" / "hero-light-960.webp"). */
  responsive?: boolean;
};

/**
 * Renders the dark and light renders of a generated image; CSS shows the one
 * that matches the active theme (.theme-dark / .theme-light). Hidden lazy
 * images are not downloaded, so each visitor fetches one set.
 */
export function ThemedImg({ name, responsive, className = '', alt = '', ...rest }: Props) {
  const src = (variant: string) => `${basePath}/media/${name}${variant}.webp`;
  const set = (variant: string) =>
    responsive ? `${basePath}/media/${name}${variant}-960.webp 960w, ${src(variant)} 1672w` : undefined;
  return (
    <>
      <img {...rest} alt={alt} src={src('')} srcSet={set('')} className={`theme-dark ${className}`} />
      <img {...rest} alt={alt} src={src('-light')} srcSet={set('-light')} className={`theme-light ${className}`} />
    </>
  );
}
