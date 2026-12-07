'use client';

import React from 'react';
import * as RadixAccordion from '@radix-ui/react-accordion';
import '@/styles/forma.css';
import { Icon } from './Icon';

export interface AccordionItemData {
  value: string;
  title: string;
  content: React.ReactNode;
}

export interface AccordionProps {
  items: AccordionItemData[];
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  collapsible?: boolean;
  className?: string;
}

export function Accordion({
  items,
  defaultValue,
  value,
  onValueChange,
  collapsible = true,
  className = '',
}: AccordionProps) {
  return (
    <RadixAccordion.Root
      type="single"
      collapsible={collapsible}
      defaultValue={defaultValue}
      value={value}
      onValueChange={onValueChange}
      className={className}
    >
      {items.map((item) => (
        <RadixAccordion.Item key={item.value} value={item.value} className="fm-accordion__item">
          <RadixAccordion.Header style={{ margin: 0 }}>
            <RadixAccordion.Trigger className="fm-accordion__trigger">
              <span>{item.title}</span>
              <Icon name="expand" size={16} className="fm-accordion__chevron" />
            </RadixAccordion.Trigger>
          </RadixAccordion.Header>
          <RadixAccordion.Content className="fm-collapse" forceMount>
            <div>
              <div style={{ paddingBottom: 14, color: 'var(--fm-muted)' }}>{item.content}</div>
            </div>
          </RadixAccordion.Content>
        </RadixAccordion.Item>
      ))}
    </RadixAccordion.Root>
  );
}
