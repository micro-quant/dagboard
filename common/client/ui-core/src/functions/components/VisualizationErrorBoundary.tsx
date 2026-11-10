import { t } from '@microquant/model/core/i18n/locale';
import { Component, type ReactNode } from 'react';
import { Stack, Text, Title } from '@mantine/core';
import CustomIcon from '@microquant/ui-kit/core/custom/CustomIcon.tsx';

interface VisualizationErrorBoundaryProps {
  children: ReactNode;
  /** Any value: a change of it clears the error */
  resetKey?: unknown;
  /** Called as it catches an error, which it then shows in place of its children */
  onCatch?: (error: Error) => void;
  /** Called each time it draws its children without an error */
  onRecover?: () => void;
}

interface VisualizationErrorBoundaryState {
  hasError: boolean;
  error?: Error & { renderMsg?: string };
}

export class VisualizationErrorBoundary extends Component<
  VisualizationErrorBoundaryProps,
  VisualizationErrorBoundaryState
> {
  constructor(props: VisualizationErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(
    error: Error
  ): VisualizationErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidUpdate(prevProps: VisualizationErrorBoundaryProps) {
    if (!this.state.hasError) this.props.onRecover?.();
    if (prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: undefined });
    }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.warn('Visualization rendering error:', error, errorInfo);
    this.props.onCatch?.(error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <Stack
          align="center"
          justify="center"
          style={{ height: '100%', width: '100%' }}
        >
          <CustomIcon icon="tabler:alert-triangle" size="xl" color="red" />
          <Title order={4}>{t("Couldn't draw the chart")}</Title>
          <Text c="red" ta="center">
            {this.state.error?.message ||
              this.state.error?.renderMsg ||
              t('Check the brick, then run it again.')}
          </Text>
        </Stack>
      );
    }

    return this.props.children;
  }
}
