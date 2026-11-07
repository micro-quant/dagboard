"""The runner's code, one module per part of a brick's call.

bridge_core.runner is where hosts import it from: it runs the call, with these modules' parts, and
re-exports their names. Each module imports only those above it in this list.

- arguments: the arguments that call a brick with its inputs, by name;
- environment: the call's env vars as os.environ while it runs, and the env vars, working
  directory and time zone put back after it;
- text: the text a call gives back, with any lone surrogate replaced and the values of secure env
  vars masked;
- output: stdout and stderr captured into the call's logs, a line to an entry, and written to the
  app's logger after it;
- brick_code: a temporary brick's code: the file name it shows under, and the code objects
  compiled from it;
- warning: the warnings a brick raises, shown in its call's logs on every call;
- errors: what a brick that raises gives back: its stack trace, the line it was raised on and the
  error's message.
"""
