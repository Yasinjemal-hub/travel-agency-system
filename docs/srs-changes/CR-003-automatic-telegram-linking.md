# CR-003: Automatic Telegram linking

- **Status:** approved (requested by the project owner on 1 Jan 2027)
- **Changes:** TG-02 ("never link by phone"), TGC-06 of CR-002 ("the person in the chat is never told")
- **Unchanged:** personal links and QR codes still work; staff can still unlink a chat

## Why
Somebody who started the bot had to wait until an agent created a profile and a personal link, and the agent had to find a way
to send that link.

## New rules
| ID | Requirement |
|---|---|
| ATL-01 | Telegram does not give a phone number on Start. The bot asks for it with a button; only the sender's own number, as confirmed by Telegram, is used. A typed number never links |
| ATL-02 | When an active customer has this number, the chat is linked to that customer |
| ATL-03 | When nobody has it, a customer is created with the Telegram name and the number, and linked. Managers are notified of the new customer |
| ATL-04 | A person whose number is already known is linked when they press Start |
| ATL-05 | What the person wrote before (the last 10 messages and files) moves to the agents' inbox |
| ATL-06 | Left to an agent: inactive customers, customers with another linked Telegram account, and customers whose Telegram was unlinked by staff. These people stay in Telegram contacts |
| ATL-07 | Each automatic link is written to the audit log (`TELEGRAM_AUTO_LINKED`) |
| ATL-08 | When an agent creates a personal link for somebody who wrote to the bot, the bot sends it to that chat. The agent sees whether it was sent and can still copy it |

## Accepted risk
A linked chat shows the customer's trips. If a profile holds an old or mistyped number, the person who owns that number now is
linked to it. Staff can unlink the chat on the customer's profile; it is then not linked automatically again.
