import { render, screen } from '@testing-library/react';
import { ReasonType } from '@avaya/infinity-agent-sdk';
import { describe, expect, it, vi } from 'vitest';
import { ChangeStatusControl } from './ChangeStatusControl';

describe('ChangeStatusControl', () => {
  it('keeps status controls usable when the current status is unavailable', () => {
    render(
      <ChangeStatusControl
        menuOpen={false}
        currentStatus={null}
        reasonCodes={[{ type: ReasonType.AVAILABLE, reason: 'Ready' }]}
        loading={false}
        onApply={vi.fn().mockResolvedValue(true)}
      />
    );

    expect(screen.getByRole('button', { name: 'Apply' })).toBeEnabled();
  });
});
