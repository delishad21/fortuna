# Fortuna brand

`fortuna.png` is the original supplied attachment, copied without image modification.
Run `npm run brand:sync` inside `mobile/` to synchronize both apps (it needs `npm ci` in `frontend/` first, for sharp).
Expo gets the original for launcher/adaptive icons and splash. The web gets small copies in `frontend/src/assets/brand/`: a 384 px WebP for the shared `BrandMark` component, a 192 px icon and a 180 px Apple icon. `app/layout.tsx` and `BrandMark` import them, so Next serves them at hashed `/_next/static/media/` URLs that browsers cache for a year.
