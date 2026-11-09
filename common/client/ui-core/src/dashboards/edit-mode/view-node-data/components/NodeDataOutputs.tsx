import { t } from '@microquant/model/core/i18n/locale';
import { Box, Center, Code, Stack, Text } from '@mantine/core';
import type { NodeLogEntryJson } from '@microquant/contracts/shared/dag';
import type {
  ErrorOrNamedVariableWithValues,
  ErrorValue,
  NodeType,
} from '@microquant/model/dashboards/types/DashboardWrapper';

import { FormField } from '../../../../core/common/CommonForm/components/FormField.tsx';

type NodeDataOutputsProps = {
  node: NodeType;
  outputs: ErrorOrNamedVariableWithValues | undefined;
};

export const NodeDataOutputs = ({ node, outputs }: NodeDataOutputsProps) => {
  const logs = outputs?.logs || [];

  // an error comes with no values, so it is checked first
  if (outputs?.error) {
    return (
      <Stack>
        <NodeError error={outputs.error} />
        <NodeLogs logs={logs} />
      </Stack>
    );
  }

  if (outputs === undefined || outputs.values.length === 0) {
    return (
      <Stack>
        <NoOutputs />
        <NodeLogs logs={logs} />
      </Stack>
    );
  }

  // this is so only the first table in this section will be expanded AND rendered
  const firstTableIndex = outputs.values.findIndex(
    (value) => value.container === 'series' || value.container === 'dataframe'
  );

  return (
    <Stack>
      {node.outputs.map((value, i) => {
        const matchingOutput = outputs.values.find(
          (v) => v.name === value.name
        );

        if (!matchingOutput) {
          console.warn(
            `No matching input found for ${value.name} of type ${value.type} and container`
          );

          return null;
        }

        return (
          <Box w="100%" key={i}>
            <FormField
              field={matchingOutput}
              value={matchingOutput.value}
              onChange={() => {}}
              readOnly
              withTypeHints
              sectionsDefaultClosed={i === firstTableIndex ? false : true}
              styleProps={{
                mah: 300,
              }}
            />
          </Box>
        );
      })}
      <NodeLogs logs={logs} />
    </Stack>
  );
};

const NoOutputs = () => (
  <Center>
    <Text>{t('No Outputs')}</Text>
  </Center>
);

// The error with its stacktrace, and, with withAllDetails, its other details too. Its message may
// hold a word longer than the panel is wide, such as a brick's module path, which a centred flex
// item would push past both edges, so it breaks anywhere it must.
export const NodeError = ({
  error,
  withAllDetails = false,
}: {
  error: ErrorValue;
  withAllDetails?: boolean;
}) => {
  const { stacktrace, ...otherDetails } = error.details || {};
  const otherDetailKeys = withAllDetails ? Object.keys(otherDetails) : [];
  return (
    <Stack gap="xs">
      <Center>
        <Text c="red" style={{ overflowWrap: 'anywhere' }}>
          {t('Error {code}: {message}', { code: error.code, message: error.msg })}
        </Text>
      </Center>
      {otherDetailKeys.map((key) => (
        <Text key={key} size="sm">
          <Text span fw={600} size="sm">
            {`${key}: `}
          </Text>
          {otherDetails[key]}
        </Text>
      ))}
      {stacktrace && (
        <Code block c="red">
          {stacktrace}
        </Code>
      )}
    </Stack>
  );
};

// what the node wrote to stdout and stderr, with stderr in red, and without withTitle, no title
export const NodeLogs = ({
  logs,
  withTitle = true,
}: {
  logs: NodeLogEntryJson[];
  withTitle?: boolean;
}) => {
  if (logs.length === 0) {
    return null;
  }

  return (
    <Stack gap="xs">
      {withTitle && <Text fw={500}>{t('Logs')}</Text>}
      <Code block>
        {logs.map((log, i) => {
          const msg = log.message || '';
          return (
            <Text
              key={i}
              span
              fz="xs"
              c={log.type === 'STDERR' ? 'red' : undefined}
            >
              {msg.endsWith('\n') ? msg : `${msg}\n`}
            </Text>
          );
        })}
      </Code>
    </Stack>
  );
};
