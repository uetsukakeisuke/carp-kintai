'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

export function FontStyles() {
  const path = usePathname();
  useEffect(() => {
    if (path === '/manage' || path.startsWith('/manage/')) return;
    if (document.getElementById('custom-font-styles')) return;
    const link = document.createElement('link');
    link.id = 'custom-font-styles';
    link.rel = 'stylesheet';
    link.href = '/fonts/v1/fonts.css';
    document.head.appendChild(link);
  }, [path]);
  return null;
}
