import { useEffect, useState } from 'react';
import { fetchCredits } from '../api.js';

// false while loading and when the credit system is switched off
// (pseo_credit_settings.mode = 'off'), so credit UI never flashes in and out.
export function useCreditsEnabled() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetchCredits()
      .then((c) => !cancelled && setEnabled(c?.mode !== 'off'))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return enabled;
}
