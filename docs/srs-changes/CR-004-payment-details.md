# CR-004: Payment details for the customer

- **Status:** approved (requested by the project owner on 1 Jan 2027)
- **Adds to:** INQ-07 (convert to sale), SAL-03 (payments), USR-05 (settings), TG-08 (stored messages)
- **Unchanged:** only finance confirms a payment; a customer's "I have paid" never changes a payment or a sale

## Why
After an inquiry became a sale, the customer was not told where to pay. Agents typed the account number by hand.

## New rules
| ID | Requirement |
|---|---|
| PAYD-01 | Administrators keep the agency's bank accounts in Settings: bank, account name, account number and currency (at most 10). Every change is in the audit log with the old and new values |
| PAYD-02 | After an inquiry is converted, the sale opens with the payment details ready to send. They can be sent again from the sale until it is paid |
| PAYD-03 | The message shows the amount not yet paid or recorded, the payment due date, the accounts in the currency of the sale, and the sale reference to write as payment reason |
| PAYD-04 | The sales agent of the sale, managers and administrators can send it. Agents choose no account and type no number |
| PAYD-05 | It goes to the customer's linked Telegram chat with the buttons "I have paid" and "I need help paying". Without a linked chat the agent copies the text |
| PAYD-06 | Nothing is sent for a closed sale, a paid sale, or one whose recorded payments cover the amount. A second click within 5 minutes sends nothing new |
| PAYD-07 | Payment reminders on Telegram and by e-mail also show the accounts in the currency of the sale and the payment reason. Without such an account the reminder goes out as before |
| PAYD-08 | The bot menu has "How to pay". A linked customer gets the payment details of each booking still owed (at most 5, the first due first). Nobody else sees an amount |
