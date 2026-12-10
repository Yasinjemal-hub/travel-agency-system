/**
 * A decorative travel photo behind the top of a page, fading into the page background before the content below it,
 * so titles stay readable and tables and forms sit on the plain background. Photos: Unsplash licence.
 */
export function PageBanner({ image }: { image: string }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-72 overflow-hidden sm:h-80">
      <img src={image} alt="" className="h-full w-full object-cover" decoding="async" />
      <div className="absolute inset-0 bg-gradient-to-b from-background/55 via-background/80 to-background" />
    </div>
  );
}
