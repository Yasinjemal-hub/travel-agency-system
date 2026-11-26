import photo from '@/assets/images/login-portal-4k.webp';

/** Full-screen beach photo with a navy tint, behind the portal's sign-in and registration cards. Unsplash licence. */
export function PhotoBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10">
      <img src={photo} alt="" className="h-full w-full object-cover" fetchPriority="high" decoding="async" />
      <div className="absolute inset-0 bg-gradient-to-br from-navy/70 via-navy/40 to-navy/75" />
    </div>
  );
}
