detach() {
  nohup "$@" > /dev/null 2>&1 &
  status=$?
  pid=$!

  if [ "$status" -eq 0 ]; then
    proc_name=$(ps -p "$pid" -o comm= 2>/dev/null)
    proc_cmd=$(ps -p "$pid" -o cmd= 2>/dev/null)

    echo "Successfully launched '$proc_cmd' and detached from session"
    echo "Main PID: $pid   Name: $proc_name"

    children=$(pgrep -P "$pid" 2>/dev/null)
    if [ -n "$children" ]; then
      echo "Child processes:"
      for c in $children; do
        cname=$(ps -p "$c" -o comm= 2>/dev/null)
        ccmd=$(ps -p "$c" -o cmd= 2>/dev/null)
        echo "  PID: $c   Name: $cname"
        echo "    Command: $ccmd"
      done
    else
      echo "No child processes detected"
    fi

  else
    echo "Something occurred when launching and detaching '$*' from session"
  fi
}
