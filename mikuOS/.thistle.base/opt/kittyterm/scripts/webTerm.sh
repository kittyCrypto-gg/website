echo -ne "\033]0;Webterm Server\007"

export HOST="127.0.0.1"
export PORT="2224"
export NODE_NO_WARNINGS=1

if ! ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE '(:|\.)2224$'; then
  sleep 2
  while true; do
    cd /home/kitty/nodeapps/webTerm
    npx ts-node ./server.ts
    code=$?
    echo "webTerm server crashed with exit code $code  Respawning main..." >&2
    sleep 1
  done
fi

exit 0
