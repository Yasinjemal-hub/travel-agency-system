import heroImage from '@/assets/images/yasin-hero-cropped.png';

/** Source artwork is 480 × 444; the airliner sits in this rectangle of it. */
const SOURCE_WIDTH = 480;
const PLANE = { x: 226, y: 62, w: 214, h: 104 };

/**
 * The airliner from the brand artwork, cropped to a fixed height. Used by the dashboard banner
 * and the sidebar promo card so both show the same photo.
 */
export function PlanePhoto({ height, className }: { height: number; className?: string }) {
  const scale = height / PLANE.h;
  return (
    <div
      aria-hidden
      className={className}
      style={{ position: 'relative', overflow: 'hidden', height, width: PLANE.w * scale }}
    >
      <img
        src={heroImage}
        alt=""
        draggable={false}
        className="pointer-events-none absolute max-w-none select-none"
        style={{ width: SOURCE_WIDTH * scale, left: -PLANE.x * scale, top: -PLANE.y * scale }}
      />
    </div>
  );
}
