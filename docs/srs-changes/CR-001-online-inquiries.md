# CR-001: Online inquiries and customer accounts

- **Status:** approved (reported by the project owner on 26 Dec 2026)
- **Changes:** SRS section 2 ("Customers never log in; they only talk to the bot, and staff do all data entry"), INQ-01, TG-02
- **Unchanged:** staff check prices by hand, and only staff turn an inquiry into a sale (INQ-07)

## Why
Customers want to ask for a price online at any hour. Requiring an account at that point would lose requests.

## New rules
| ID | Requirement | Phase |
|---|---|---|
| WEB-01 | Anyone can send an inquiry on the website without an account: name, phone, trip. It arrives as New and unassigned, with channel "website" | 1 |
| WEB-02 | The visitor gets a private link to follow that one inquiry. The link is shown once, works for 90 days, and only a hash of its code is stored | 1 |
| WEB-03 | The private page shows only what the visitor typed, the progress, and options already sent. It never shows profile data, staff notes or unsent prices | 1 |
| WEB-04 | The form never reveals whether a phone number is already a customer | 1 |
| WEB-05 | Requests are limited per address and per phone number, and an administrator can switch the form off | 1 |
| WEB-06 | An account is needed only to accept an option or see bookings online. The phone number must be proven (Telegram) | 2 |
| WEB-07 | An existing customer claims their profile through a link from staff; no duplicate is created | 2 |
| WEB-08 | A customer can reset a forgotten password | 2 |
| WEB-09 | A signed-in customer can accept an option. Staff confirm seat and price, then convert it to a sale | 3 |

Walk-in, phone and Telegram customers can still buy through an agent without any account.
