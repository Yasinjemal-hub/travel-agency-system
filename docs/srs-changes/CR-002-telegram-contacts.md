# CR-002: Telegram contacts

- **Status:** approved (requested by the project owner on 27 Dec 2026)
- **Changes:** TG-02 ("a bare /start answers: contact the agency"). TG-03 now also covers people without a profile
- **Unchanged:** a chat is connected to a customer only by a staff-issued personal link (or self-registration, when switched on), never by phone number (**replaced by [CR-003](CR-003-automatic-telegram-linking.md)**)

## Why
People who found the bot themselves got "contact the agency", and what they wrote was not saved. Staff never saw them.

## New rules
| ID | Requirement |
|---|---|
| TGC-01 | A bare /start or a message from somebody who is not linked saves their Telegram name and username as a contact. Staff accounts are not contacts |
| TGC-02 | The bot asks for the phone number with a button. Only the sender's own number is accepted |
| TGC-03 | Their messages are saved, at most 50 per chat in 24 hours. Once the chat is linked they show on the customer's profile |
| TGC-04 | Administrators, managers, sales and support see the contacts who are not linked yet. Finance does not |
| TGC-05 | Administrators and managers are notified once per new contact |
| TGC-06 | When the number belongs to a customer, staff see which one. The person in the chat is never told |
| TGC-07 | Permanently deleting a customer also deletes the contact of their linked chat |
