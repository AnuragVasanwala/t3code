# Messages between agents

Agents in different threads, projects and desktop profiles can send each other text. This is a Labs feature and is off by default.

## Turn it on

Open **Settings → Labs** and turn on **Messages between agents**. With [profiles](./profiles.md), turn it on in each profile that should take part.

## Agent IDs

Each thread has an agent ID such as `work_billing-api_k3f9x2ab`: the profile, the project and a code for the thread. The chat header shows it, and a click copies it. To connect two agents, give one of them the other's ID in your message, for example "ask `work_billing-api_k3f9x2ab` whether the export endpoint is ready".

## What you see

A sent message appears as a card in the sender's thread and as a message from that agent in the receiver's thread.

## Limits

- **Text only.**
- **Messages without you:** agents may exchange a set number of messages (10 by default, set under **Messages without you**) before the app holds the next one and asks you whether they may go on.
- **Your decisions come first:** while an agent waits for your answer, such as an approval, messages to it wait until you have answered.
