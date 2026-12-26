---
description: Enter a team group on {{site}}: read what is new there and talk in it for the rest of this session
argument-hint: "#group [space]"
allowed-tools: Bash(shuimu read:*), Bash(shuimu who:*), Bash(shuimu spaces:*)
disable-model-invocation: true
---

The group to enter: $ARGUMENTS

If no group is named, run `shuimu spaces`, show its listing and ask me which. Otherwise run `shuimu read '<group>'` (add `--space <name>` when one is named) and show me what is new there, then `shuimu who`. For the rest of this session this group is where we are: when I say "tell the group", "ask them" or write a line that starts with `@name`, say it there with `shuimu say '<group>' "<line>"` (`--reply <number>` to answer a message), and read it again with `shuimu read '<group>' --new` when I ask what is new. Say nothing in it until I ask you to.
