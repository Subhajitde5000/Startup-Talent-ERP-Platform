import { Plus_Jakarta_Sans, Inter } from 'next/font/google';

export const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800'],
  variable: '--fm-font-plus-jakarta',
  display: 'swap',
});

export const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--fm-font-inter',
  display: 'swap',
});

export const formaFontClassName = `${plusJakartaSans.variable} ${inter.variable}`;
