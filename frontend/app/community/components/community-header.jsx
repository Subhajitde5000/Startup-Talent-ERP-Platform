'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  MessageSquare,
  CheckCircle2,
  ChevronDown,
  PlusCircle,
  Globe,
} from 'lucide-react';
import NotificationDropdown from '@/components/notification-dropdown';
import { roleLabel } from '../community-format';

/**
 * The standalone community header. `viewer` is the signed-in member (null
 * while loading); the dropdown lists only the roles they hold, and picking
 * one is the role they post as (D6). Search arrives with Step 13e.
 */
export default function CommunityHeader({
  viewer,
  onSelectRole,
  onOpenCompose,
}) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const canSwitch = Boolean(viewer && onSelectRole && viewer.roles.length > 1);

  return (
    <header className="sticky top-0 z-30 border-b border-[#E5E1D8] bg-white/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
        {/* Brand & Title */}
        <div className="flex items-center gap-3">
          <Link
            href="/community"
            className="flex items-center gap-2 text-[#0F1B2D] transition hover:opacity-90"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0F1B2D] text-white shadow-sm">
              <MessageSquare size={18} className="text-[#B8955A]" />
            </div>
            <div>
              <span className="font-serif text-lg font-bold tracking-tight text-[#0F1B2D]">
                Community
              </span>
              <span className="hidden text-[10px] font-medium uppercase tracking-wider text-[#7B8CA3] sm:inline-block sm:ml-2">
                Verified Exchange
              </span>
            </div>
          </Link>

          <Link
            href="/community"
            className="hidden lg:flex items-center gap-1.5 rounded-full border border-[#E5E1D8] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-semibold text-[#0F1B2D] hover:bg-white hover:border-[#0F1B2D] transition shadow-2xs"
            title="Go to Global Community Hub"
          >
            <Globe size={12} className="text-[#B8955A]" />
            <span>Global Hub</span>
          </Link>
        </div>

        {/* Actions & Posting Role */}
        <div className="flex items-center gap-3">
          {onOpenCompose && (
            <button
              onClick={() => onOpenCompose('Question')}
              disabled={!viewer}
              className="flex items-center gap-1.5 rounded-lg bg-[#0F1B2D] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#1C2B42] transition disabled:opacity-40"
            >
              <PlusCircle size={14} className="text-[#B8955A]" />
              <span className="hidden sm:inline">Start Post</span>
            </button>
          )}

          {/* Notifications Dropdown */}
          <NotificationDropdown role={viewer?.activeRole || 'all'} />

          {/* Posting Role Dropdown */}
          {viewer ? (
            <div className="relative">
              <button
                onClick={() => canSwitch && setDropdownOpen(!dropdownOpen)}
                aria-haspopup={canSwitch ? 'menu' : undefined}
                aria-expanded={canSwitch ? dropdownOpen : undefined}
                className="flex items-center gap-2 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] p-1.5 pr-2.5 text-xs text-[#0F1B2D] hover:border-[#0F1B2D] transition"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0F1B2D] text-[11px] font-bold text-white shrink-0">
                  {viewer.avatar}
                </span>
                <span className="hidden text-left sm:block">
                  <span className="flex items-center gap-1">
                    <span className="font-bold text-[#0F1B2D] text-[11px]">{viewer.name}</span>
                    {viewer.verified && (
                      <CheckCircle2 size={11} className="text-[#B8955A]" />
                    )}
                  </span>
                  <span className="block text-[10px] text-[#5A6E85]">{roleLabel(viewer.activeRole)}</span>
                </span>
                {canSwitch && <ChevronDown size={13} className="text-[#7B8CA3]" />}
              </button>

              {dropdownOpen && canSwitch && (
                <div role="menu" className="absolute right-0 mt-2 w-64 rounded-xl border border-[#E5E1D8] bg-white p-2 shadow-xl z-50 animate-in fade-in slide-in-from-top-1">
                  <div className="px-2 py-1.5 border-b border-[#F2EFE9] mb-1">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-[#7B8CA3]">
                      Post As
                    </p>
                  </div>

                  <div className="space-y-1">
                    {viewer.roles.map((role) => {
                      const isSelected = role === viewer.activeRole;
                      return (
                        <button
                          key={role}
                          role="menuitem"
                          onClick={() => {
                            onSelectRole(role);
                            setDropdownOpen(false);
                          }}
                          className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                            isSelected
                              ? 'bg-[#0F1B2D] text-white font-semibold'
                              : 'text-[#0F1B2D] hover:bg-[#FAF8F4]'
                          }`}
                        >
                          <span
                            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                              isSelected ? 'bg-[#B8955A] text-white' : 'bg-[#0F1B2D] text-white'
                            }`}
                          >
                            {viewer.avatar}
                          </span>
                          <span className="truncate">
                            <span className="block truncate">{viewer.name}</span>
                            <span
                              className={`block truncate text-[10px] ${
                                isSelected ? 'text-[#D6D0C4]' : 'text-[#7B8CA3]'
                              }`}
                            >
                              {roleLabel(role)}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <span className="h-10 w-32 animate-pulse rounded-lg border border-[#E5E1D8] bg-[#FAF8F4]" aria-hidden="true" />
          )}
        </div>
      </div>
    </header>
  );
}
