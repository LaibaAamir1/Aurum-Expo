import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Provider } from 'react-redux';

import { Button } from '@/components';
import { makeStore } from '@/store';
import { ThemeProvider } from '@/theme/ThemeProvider';

function wrap(ui: ReactNode) {
  return (
    <Provider store={makeStore()}>
      <ThemeProvider>{ui}</ThemeProvider>
    </Provider>
  );
}

describe('Button', () => {
  it('renders its label as an accessible button and handles presses', async () => {
    const onPress = jest.fn();
    await render(wrap(<Button label="Save" onPress={onPress} />));
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('does not fire when disabled', async () => {
    const onPress = jest.fn();
    await render(wrap(<Button label="Save" disabled onPress={onPress} />));
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(onPress).not.toHaveBeenCalled();
  });
});
