import { useEffect } from 'react';

/**
 * Lets staff add the workspace to their phone's home screen as an app ("Tip-offs"), until there is
 * a mobile app. Only staff pages link the manifest, so the public site is not offered as the staff
 * app. It opens at sign-in, which sends signed-in staff straight to their start page.
 */
export function useStaffManifest() {
  useEffect(() => {
    if (document.querySelector('link[rel="manifest"]')) return;
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = '/staff-manifest.json';
    document.head.append(link);
  }, []);
}
