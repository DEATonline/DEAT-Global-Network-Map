import React from 'react';
import { Plane } from 'lucide-react';
import { DISCORD_INVITE_URL, DiscordIcon } from './DiscordWelcomeModal';

export const PILOPS_COMPANY_URL = 'https://pilops.com/en/app/companies/cmukfezophtjtk00iecgiq8n1';

interface DeatLoaderPopupProps {
  hidden?: boolean;
  onOpenLoaderGuide: () => void;
}

interface QuickActionItem {
  href?: string;
  action?: 'loader-guide';
  label: string;
  bgClass: string;
  shadowClass: string;
  ringClass: string;
  icon: React.ReactNode;
}

const QUICK_LINKS: QuickActionItem[] = [
  {
    action: 'loader-guide',
    label: 'Get DEAT LOADER',
    bgClass: 'bg-[#EE1C25] hover:bg-[#d8161f]',
    shadowClass: 'shadow-[0_8px_20px_-6px_rgba(238,28,37,0.55),0_2px_8px_rgba(0,0,0,0.2)]',
    ringClass: 'ring-white/25',
    icon: (
      <img
        src="./assets/aistudio/deatlogo_5deb94bb.svg"
        alt=""
        aria-hidden="true"
        className="h-5 w-5 object-contain brightness-0 invert"
      />
    ),
  },
  {
    href: DISCORD_INVITE_URL,
    label: 'Join us on Discord',
    bgClass: 'bg-[#5865F2] hover:bg-[#4752C4]',
    shadowClass: 'shadow-[0_8px_20px_-6px_rgba(88,101,242,0.5),0_2px_8px_rgba(0,0,0,0.2)]',
    ringClass: 'ring-white/25',
    icon: <DiscordIcon className="h-5 w-5" />,
  },
  {
    href: PILOPS_COMPANY_URL,
    label: 'Join us on Pilops',
    bgClass: 'bg-[#12161f] hover:bg-[#1e2533]',
    shadowClass: 'shadow-[0_8px_20px_-6px_rgba(18,22,31,0.5),0_2px_8px_rgba(0,0,0,0.22)]',
    ringClass: 'ring-white/20 dark:ring-white/25',
    icon: <Plane className="h-5 w-5" aria-hidden="true" />,
  },
];

export function DeatLoaderPopup({ hidden = false, onOpenLoaderGuide }: DeatLoaderPopupProps) {
  if (hidden) return null;

  return (
    <nav
      aria-label="DEAT quick links"
      className="fixed top-[74px] left-4 sm:top-[84px] sm:left-7 z-20 flex flex-col items-start gap-2.5"
    >
      {QUICK_LINKS.map((item) => {
        const sharedClassName = `group inline-flex h-11 items-center overflow-hidden rounded-full text-white ring-1 ring-inset ${item.ringClass} ${item.bgClass} ${item.shadowClass} transition-[background-color,transform,box-shadow] duration-200 ease-out active:scale-[0.97] motion-reduce:transition-none cursor-pointer`;
        const innerContent = (
          <>
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center">
              {item.icon}
            </span>
            <span className="grid grid-cols-[0fr] group-hover:grid-cols-[1fr] group-focus-visible:grid-cols-[1fr] transition-[grid-template-columns] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none">
              <span className="overflow-hidden">
                <span className="block pr-4 text-xs font-bold tracking-tight whitespace-nowrap opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-150 motion-reduce:transition-none">
                  {item.label}
                </span>
              </span>
            </span>
          </>
        );

        if (item.action === 'loader-guide') {
          return (
            <button
              key={item.label}
              type="button"
              onClick={onOpenLoaderGuide}
              aria-label={item.label}
              title={item.label}
              className={sharedClassName}
            >
              {innerContent}
            </button>
          );
        }

        return (
          <a
            key={item.label}
            href={item.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={item.label}
            title={item.label}
            className={sharedClassName}
          >
            {innerContent}
          </a>
        );
      })}
    </nav>
  );
}
