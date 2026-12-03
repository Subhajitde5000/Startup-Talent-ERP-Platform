'use client';

import React from 'react';
import '@/styles/forma.css';
import { Icon } from './Icon';

export interface StageStep {
  id: string;
  label: string;
}

export interface StageStepperProps {
  steps: StageStep[];
  currentIndex: number;
  className?: string;
}

export function StageStepper({ steps, currentIndex, className = '' }: StageStepperProps) {
  return (
    <ol className={`fm-stepper ${className}`.trim()} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {steps.map((step, index) => {
        const isDone = index < currentIndex;
        const isCurrent = index === currentIndex;
        const stateClass = isDone ? 'fm-step--done' : isCurrent ? 'fm-step--current' : '';
        return (
          <li key={step.id} className={`fm-step ${stateClass}`.trim()} aria-current={isCurrent ? 'step' : undefined}>
            <div className="fm-step__track">
              <span className="fm-step__dot">
                {isDone ? <Icon name="done" size={14} /> : index + 1}
              </span>
              {index < steps.length - 1 && <span className="fm-step__line" aria-hidden="true" />}
            </div>
            <div className="fm-step__label">{step.label}</div>
          </li>
        );
      })}
    </ol>
  );
}
