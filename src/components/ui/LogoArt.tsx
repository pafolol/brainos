/**
 * SVG logos, inlined. By default a single-colour logo takes the module's
 * accent colour instead of its brand colours; pass `original` for a
 * full-colour logo that should be shown as drawn.
 *
 * `svg` must be trusted, bundled markup (import it with `?raw`).
 */
interface LogoProps {
  svg: string;
  /** Keep the logo's own colours instead of tinting it. */
  original?: boolean;
}

/** Large logo on the right of a home tile. */
export function LogoArt({ svg, original }: LogoProps) {
  return (
    <div
      className="tile-logo"
      data-original={original || undefined}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

/** The same logo as a module icon; sized by whatever contains it. */
export function LogoIcon({ svg, original }: LogoProps) {
  return (
    <span
      className="logo-icon"
      data-original={original || undefined}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
