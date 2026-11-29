import heroImage from '@/assets/images/yasin-hero-cropped.png';

/**
 * Left-hand brand artwork.
 *
 * The PNG (480 × 444) has a curved edge baked into its right side, but at that resolution it turns
 * jagged once stretched to screen height. So the image is drawn 6 % wider than the column (its rough
 * edge falls outside), and a vector curve — glossy blue ribbons fading into the panel's white —
 * is drawn on top. Vector paths stay smooth at any size.
 */
export function TravelHeroBackdrop() {
  return (
    <div
      className="sticky top-0 hidden h-screen shrink-0 overflow-hidden bg-white lg:block"
      style={{ aspectRatio: '456 / 444', maxWidth: '67vw' }}
    >
      <img
        src={heroImage}
        alt="Yasin Travel - Your Trusted Travel Partner"
        className="pointer-events-none absolute inset-y-0 left-0 h-full w-[106%] max-w-none origin-center scale-[1.03] select-none object-cover object-left"
        style={{ filter: 'saturate(1.04) contrast(1.02)' }}
      />

      {/* Soft vignette so the photo eases into the curve instead of meeting it hard */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 w-1/4 bg-gradient-to-r from-transparent to-[#0B63B6]/20"
      />

      <svg
        aria-hidden
        className="pointer-events-none absolute inset-y-0 -right-1 h-full w-[calc(15%+4px)]"
        viewBox="0 0 100 1000"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="heroRibbonOuter" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#7FC4F6" stopOpacity="0.15" />
            <stop offset="100%" stopColor="#B9DDF8" stopOpacity="0.65" />
          </linearGradient>
          <linearGradient id="heroRibbonInner" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3B8FE0" />
            <stop offset="35%" stopColor="#CFE6FA" />
            <stop offset="100%" stopColor="#E4F1FC" />
          </linearGradient>
          <linearGradient id="heroPanelFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#FFFFFF" />
          </linearGradient>
          <filter id="heroEdgeGlow" x="-50%" y="-5%" width="200%" height="110%">
            <feGaussianBlur stdDeviation="4" />
          </filter>
        </defs>

        {/* Outer translucent glow band */}
        <path
          d="M100 0 L22 0 C 2 190, -4 380, 16 560 C 32 720, 40 870, 28 1000 L100 1000 Z"
          fill="url(#heroRibbonOuter)"
        />
        {/* Blue sweep ribbon */}
        <path
          d="M100 0 L48 0 C 24 190, 18 380, 36 560 C 51 720, 60 870, 50 1000 L100 1000 Z"
          fill="url(#heroRibbonInner)"
          opacity="0.9"
        />
        {/* Soft shadow under the white edge for depth */}
        <path
          d="M66 0 C 42 190, 36 380, 53 560 C 67 720, 76 870, 67 1000"
          fill="none"
          stroke="#0B63B6"
          strokeOpacity="0.35"
          strokeWidth="6"
          filter="url(#heroEdgeGlow)"
        />
        {/* White panel edge */}
        <path
          d="M100 0 L68 0 C 44 190, 38 380, 55 560 C 69 720, 78 870, 69 1000 L100 1000 Z"
          fill="url(#heroPanelFill)"
        />
        {/* Crisp highlight line along the edge */}
        <path
          d="M68 0 C 44 190, 38 380, 55 560 C 69 720, 78 870, 69 1000"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}
export default TravelHeroBackdrop;
