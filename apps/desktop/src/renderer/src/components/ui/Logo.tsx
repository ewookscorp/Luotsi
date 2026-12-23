/* Modified for Luotsi on 2026-12-21: independent identity and local desktop operation. */
import { cn } from './cn';
/** Luotsi's original compass mark, separate from the upstream product identity. */
export function LogoMark({ size = 40, className }: { size?: number; className?: string }) {
  return <svg viewBox="0 0 100 100" width={size} height={size} className={className} aria-hidden>
    <circle cx="50" cy="50" r="29" fill="none" stroke="currentColor" strokeWidth="3" opacity=".55" />
    <path d="M68 26 56 56 26 68 39 39Z" fill="currentColor" /><path d="m68 26-12 30-17-17Z" fill="#5eead4" />
    <circle cx="48" cy="48" r="3" fill="#102b3f" />
  </svg>;
}
export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  return <span role="img" aria-label="Luotsi" className={cn('inline-flex shrink-0 items-center justify-center rounded-[23%] bg-[#102b3f] text-white', className)} style={{ width:size,height:size }}><LogoMark size={size} /></span>;
}
export const FlatLogo = Logo;
