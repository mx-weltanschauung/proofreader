import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AlignmentEditor } from './AlignmentEditor';
import { emptyAlignment } from './draft';

afterEach(cleanup);

it('shows both selected fragments and requires explicit confirmation', async () => {
  const commit = vi.fn();
  const cancel = vi.fn();
  const select = vi.fn();
  render(
    <AlignmentEditor
      map={emptyAlignment()}
      labels={{ a: 'Левая', b: 'Правая' }}
      order={['a', 'b']}
      draft={{ kind: 'point', picks: [3, 5] }}
      onBegin={vi.fn()}
      onPick={select}
      onCommit={commit}
      onCancel={cancel}
      onGo={vi.fn()}
      onRemove={vi.fn()}
      excerpt={(axis) => (axis === 'a' ? 'Первая цитата' : 'Вторая цитата')}
    />,
  );
  expect(screen.getByText('Первая цитата')).toBeVisible();
  expect(screen.getByText('Вторая цитата')).toBeVisible();
  expect(commit).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Связать места' }));
  expect(commit).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  expect(cancel).toHaveBeenCalledOnce();
});
