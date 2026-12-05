#!/usr/bin/env bash

case "$WEB_UI_THEME" in
  light)
    ASCII_LOGO="/opt/kittyterm/data/miku.txt"
    ;;
  dark)
    ASCII_LOGO="/opt/kittyterm/data/miku-dark.txt"
    ;;
  *)
    ASCII_LOGO="/opt/kittyterm/data/miku.txt"
    ;;
esac

export ASCII_LOGO
export NEKOFETCH_TEXT="00D7D7"
