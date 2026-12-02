import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import Dialog from './Dialog';

afterEach(cleanup);

test('typing does not reset dialog focus when the parent rerenders', () => {
  function Harness() {
    const [value, setValue] = useState('');
    return <Dialog open title="编辑" onClose={() => undefined}>
      <input aria-label="名称" value={value} onChange={e => setValue(e.target.value)} />
    </Dialog>;
  }
  render(<Harness />);
  const input = screen.getByRole('textbox', { name: '名称' });
  input.focus();
  fireEvent.change(input, { target: { value: '电路' } });
  expect(input).toHaveFocus();
});
