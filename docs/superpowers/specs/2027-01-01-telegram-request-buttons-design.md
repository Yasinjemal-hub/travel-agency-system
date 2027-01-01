# Telegram flight request: answer with buttons

Status: approved 2027-01-01.

## Why

Customers type the route and dates of a flight request as free text. Tapping is faster for them and gives agents clear
answers. Destinations must come from the agency's own list (the Destinations page, table `airports`).

## What the customer sees

1. Where do you fly from? Destination buttons, in pages (More / Back).
2. Where do you fly to? The same, without the departure city.
3. One way or return?
4. Departure date: a month calendar.
5. Return date: a month calendar, only for Return.
6. How many people? 1 to 6.

Every question also has "Cancel this request".

## Rules

- Only active airports are offered, read from the database each time, so changes on the Destinations page count at once.
- Most requested destinations first (from past inquiries), then the rest A to Z.
- Typing still works. Text that matches destinations shows the matches as buttons; a place not on the list is accepted
  as written and passed to the agent.
- Past dates, and a return date before departure, cannot be picked. Days are Addis Ababa days.
- Children are written, e.g. "2 adults and 1 child".
- Agents get one message, as before. An unfinished request still reaches them after an hour, or when the customer moves on.
- A button of an earlier request, or of a question already answered, never answers the current question.

## Constraints

- No database change: `telegram_requests.answers` keeps the answers in order.
- Telegram allows 64 bytes of data per button; the request id takes 41 with its prefix.
- A request begun before this change may hold old-style answers; it must not crash or reach agents mislabelled.

## Approaches

- **Buttons in the chat (chosen):** fits how the bot works; the calendar is plain but usable.
- Open the website form from the bot: nicer calendar, but leaves the chat and needs a public web address.
- One long list of all destinations: simplest, but unusable on a phone with 125 airports.

## Not included

Multi-city trips, travel class, and creating the inquiry automatically: staff still do that from the message.
