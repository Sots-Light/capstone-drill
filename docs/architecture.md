# Build 3-8 architecture and state diagrams

## Application layers

```mermaid
flowchart TD
  Client[Browser or API client] --> Routes[HTTP router and route handlers]
  Routes --> Services[Application services]
  Services --> Rules[Domain rules]
  Services --> Repositories[Repositories and data access]
  Repositories --> Data[(SQLite database)]
```

- **Routes** may read HTTP input, call services, and format HTTP responses; they may not contain booking rules or access storage directly.
- **Services** coordinate use cases and repositories, enforce ownership and application rules, and reuse domain rules; they may not depend on HTTP response objects.
- **Domain rules** validate inputs and decide allowed business state changes; they may not perform HTTP, file, or database I/O.
- **Repositories** may read and write data; they may not decide business rules or call routes.

Build 3 introduced the router and server skeleton. Build 4 added services and a memory repository for API tests. Build 5 uses the SQLite repository for the running server so data survives restarts.

Build 6 introduced the browser interface and a mock API. Build 7 replaces that mock API with same-origin HTTP requests, adds signed bearer-token authentication, and persists accounts and app data in SQLite.
Build 8 adds an injected clock, cancellation refund policy, waitlist service, and scheduled cleanup for timed bookings and offers.

## HTTP request and data flow

```mermaid
flowchart LR
  Client["Browser or phone<br/>HTTP client"] -->|"1. HTTP request<br/>GET /health or GET /"| Node["Node.js server<br/>src/server.js"]
  Config["PORT environment variable<br/>default: 3000"] -.->|"listens on"| Node
  Node --> App["HTTP app<br/>src/http/app.js"]
  App --> Router{"Router<br/>method + path"}

  Browser["Build 7-8 pages<br/>public/*.html + JS"] -->|"fetch + bearer token"| Node

  Router -->|"GET /health"| Health["Health route"]
  Health -->|"200 JSON<br/>{ status: ok }"| App

  Router -->|"GET /, GET /index.html<br/>and static assets"| Static["Static file handler"]
  Static -->|"safe path lookup"| Public[("public/<br/>index.html and assets")]
  Public -->|"file contents"| Static
  Static -->|"200 file response"| App

  Router -->|"POST /api/events<br/>tiers, publish, unpublish"| EventRoutes["Event API routes"]
  Router -->|"GET /api/events"| SearchRoute["Event search route"]
  Router -->|"POST /api/bookings<br/>pay, refund, cancel"| BookingRoutes["Booking API routes"]
  Router -->|"waitlist join, offers, accept"| WaitlistRoutes["Waitlist API routes"]
  Router -->|"signup, login, admin actions"| AuthRoutes["Authentication and admin routes"]
  Router -->|"unknown /api path"| NotFound["JSON 404<br/>NOT_FOUND"]
  EventRoutes --> EventService["Event service"]
  SearchRoute --> EventService
  BookingRoutes --> BookingService["Booking service"]
  WaitlistRoutes --> WaitlistService["Waitlist service"]
  Maintenance["30-second maintenance job"] --> BookingService
  Maintenance --> WaitlistService
  AuthRoutes --> AuthService["Authentication service"]
  AuthService --> Passwords["scrypt password hashes"]
  AuthService --> Tokens["Signed, expiring HS256 tokens"]
  EventService -->|"validate and apply event rules"| Domain["Domain rules<br/>search, sorting, state machine"]
  BookingService -->|"validate booking transitions"| Domain
  EventService --> Repository["Async memory repository"]
  BookingService --> Repository
  WaitlistService --> Repository
  Repository --> Store[("SQLite events,<br/>tiers, bookings and tickets")]
  Repository --> Users[("SQLite accounts<br/>email, hash and role")]
  BookingService -->|"charge or refund amount in kobo"| Gateway["Mock payment gateway<br/>simulated only; no card data"]
  BookingService --> RefundPolicy["7-day / 2-day refund policy"]
  Gateway -->|"approved or declined"| BookingService
  BookingService -->|"JSON booking response"| App
  EventService -->|"JSON event response"| App

  App -->|"malformed JSON"| BadRequest["JSON 400<br/>BAD_JSON"]
  BadRequest -->|"error response"| App
  App -->|"2. HTTP response"| Client

  classDef client fill:#dae8fc,stroke:#6c8ebf,color:#000;
  classDef server fill:#d5e8d4,stroke:#82b366,color:#000;
  classDef route fill:#fff2cc,stroke:#d6b656,color:#000;
  classDef serviceLayer fill:#e1d5e7,stroke:#9673a6,color:#000;
  classDef error fill:#f8cecc,stroke:#b85450,color:#000;
  class Client client;
  class Node,App server;
  class Router,Health,Static,Public,EventRoutes,SearchRoute,BookingRoutes,WaitlistRoutes,AuthRoutes route;
  class EventService,BookingService,WaitlistService,Maintenance,RefundPolicy,AuthService,Passwords,Tokens,Domain,Repository,Store,Users,Gateway serviceLayer;
  class BadRequest,NotFound error;
```

Build 7 browser pages use `fetch` to call the HTTP API. The API validates signed tokens, checks current account status and role, and uses SQLite for account and ticketing data. API tests may inject an in-memory repository. The client can be your browser on the same computer during development; this does not require a separate Windows Server machine.

## Data model

```mermaid
erDiagram
  USER ||--o{ EVENT : organizes
  USER ||--o{ BOOKING : makes
  USER ||--o{ WAITLIST_ENTRY : joins
  EVENT ||--|{ TICKET_TIER : offers
  TICKET_TIER ||--o{ BOOKING : receives
  TICKET_TIER ||--o{ WAITLIST_ENTRY : queues
  BOOKING ||--|{ TICKET : contains

  USER {
    string id
    string email
    string role
    string status
    boolean isAdmin
  }
  EVENT {
    string id
    string organizerId
    string title
    string city
    string venue
    string startsAt
    string status
  }
  TICKET_TIER {
    string id
    string eventId
    string name
    integer priceInKobo
    integer capacity
    integer sold
  }
  BOOKING {
    string id
    string reference
    string bookedBy
    string tierId
    string status
    integer amountInKobo
    integer refundedAmountInKobo
    string createdAt
    string paidAt
  }
  TICKET {
    string id
    string bookingId
    string firstName
    string lastName
    string holderName
    integer priceInKobo
    string status
    string issuedAt
    string usedAt
    string refundedAt
  }
  WAITLIST_ENTRY {
    string id
    string tierId
    string userId
    string firstName
    string lastName
    string status
    string createdAt
    string offerExpiresAt
  }
```

Each booking contains separately identified tickets. SQLite persists user IDs and ticket records, including individual refund status. Authentication and full user profiles arrive in Build 7.

## Booking and ticket life cycles

```mermaid
stateDiagram-v2
  state "Booking lifecycle" as Booking {
    [*] --> pending
    pending --> paid
    pending --> cancelled
    paid --> checked_in: all non-refunded tickets checked in
    paid --> refunded: all tickets refunded
    paid --> cancelled
  }
  state "Ticket lifecycle (each ticket has its own ID)" as Ticket {
    [*] --> valid
    valid --> refunded: this ticket is returned
    valid --> cancelled: booking cancelled
    valid --> checked_in: this ticket is scanned
  }
```

- Booking moves are `pending -> paid|cancelled` and `paid -> checked_in|refunded|cancelled`. `cancelled`, `refunded`, and `checked_in` are final booking states.
- A ticket moves from `valid` to `refunded`, `cancelled`, or `checked_in`; those ticket states are final.
- Returning one ticket changes only that ticket to `refunded`; the other tickets remain `valid`, and the booking remains `paid` until a full-booking transition occurs.
- Build 8 adds paid-booking cancellation refunds at the selected 7-day / 2-day boundaries. A cancelled seat is handed to the next waitlist entry when possible.
- Build 8 pending bookings expire after 15 minutes; waitlist offers expire after 10 minutes. SQLite compare-and-set claims and transactions protect payments, refunds, cancellations, and seat transfers from duplicate processing.
- A booking is `checked_in` only after every ticket that has not been refunded is checked in. A scan of one ticket is a ticket-level change, not an immediate booking-level change.
- Builds 3–5 validate these moves. Build 4 pays for the booking total in kobo and supports simulated partial ticket refunds; Build 5 persists these records and reserves capacity with a conditional atomic database update. Actual payment refunds and ticket scanning are later-build behavior.

The server runs locally on the development computer and listens on `PORT` (default `3000`); it does not provision or configure a hosting machine. Build 4 adds the event and booking API routes while continuing to serve `/health` and static files.
