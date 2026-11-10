import type React from 'react';
import { Component } from 'react';

interface AppErrorBoundryProps {
  alternative: (error?: Error) => React.ReactNode;
  children: React.ReactNode;
  /** Called as it catches an error, which it then shows in place of its children */
  onCatch?: (error: Error) => void;
  /** Called each time it draws its children without an error */
  onRecover?: () => void;
}

interface AppErrorBoundryState {
  hasError: boolean;
  error?: Error;
}

class AppErrorBoundry extends Component<
  AppErrorBoundryProps,
  AppErrorBoundryState
> {
  constructor(props: AppErrorBoundryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error): void {
    this.props.onCatch?.(error);
  }

  componentDidUpdate(prevProps: Readonly<AppErrorBoundryProps>): void {
    if (!this.state.hasError) this.props.onRecover?.();
    // New children are tried again, with no error
    if (prevProps.children !== this.props.children) {
      this.setState({ hasError: false });
    }
  }

  render() {
    const { alternative, children } = this.props;
    const { hasError, error } = this.state;

    if (hasError) {
      return alternative(error);
    }

    return children;
  }
}

export default AppErrorBoundry;
