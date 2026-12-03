'use client';

import React from 'react';
import * as RadixTabs from '@radix-ui/react-tabs';
import '@/styles/forma.css';

export interface TabItem {
  value: string;
  label: string;
  content: React.ReactNode;
  disabled?: boolean;
}

export interface TabsProps {
  items: TabItem[];
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  className?: string;
}

export function Tabs({
  items,
  defaultValue,
  value,
  onValueChange,
  className = '',
}: TabsProps) {
  const initial = defaultValue ?? items[0]?.value;

  return (
    <RadixTabs.Root
      defaultValue={value === undefined ? initial : undefined}
      value={value}
      onValueChange={onValueChange}
      className={className}
    >
      <RadixTabs.List className="fm-tabs__list">
        {items.map((item) => (
          <RadixTabs.Trigger
            key={item.value}
            value={item.value}
            disabled={item.disabled}
            className="fm-tabs__trigger"
          >
            {item.label}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {items.map((item) => (
        <RadixTabs.Content key={item.value} value={item.value} style={{ marginTop: 16 }}>
          {item.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}
