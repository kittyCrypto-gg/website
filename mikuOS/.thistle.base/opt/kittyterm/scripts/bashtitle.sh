# Initialise immediately
CURRENT_IDENTITY="$USER:$PWD"
export CURRENT_IDENTITY

__on_prompt() {
  CURRENT_IDENTITY="$USER:$PWD"
  export CURRENT_IDENTITY
}

__on_command_start() {
  case "$BASH_COMMAND" in
    # Ignore internal plumbing
    __on_*|PROMPT_COMMAND*|trap* )
      return
      ;;
    # Ignore inspection / trivial commands
    echo\ *|cd\ * )
      return
      ;;
  esac

  CURRENT_IDENTITY="${BASH_COMMAND%% *}"
  export CURRENT_IDENTITY
}

trap '__on_command_start' DEBUG
PROMPT_COMMAND="__on_prompt"

