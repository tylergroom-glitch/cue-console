# Remote viewer database rules

These rules close audit finding **H2**: until now the console wrote to the
Realtime Database with no credentials, so the database had to accept anonymous
writes under `/shows`, and anyone holding or guessing a show key could overwrite
what every viewer screen in the room displayed.

## What the rules do

- **Reads stay open per show.** A viewer link is made to be handed round a room,
  so `/shows/$show` is readable by anyone who has the key. `/shows` itself is not
  readable, so the keys cannot be listed — you have to already know one.
- **Writes require a signed-in console**, and only the console that owns the show.
  The first console to publish a show records its anonymous uid in `owner`; after
  that the rules refuse every other identity.
- **Unknown keys are rejected**, and a background image is still capped at 3 MB.

Show keys are 80 bits from `crypto.getRandomValues` (audit M2), so guessing one is
not a realistic attack any more. A *named* show still has a guessable key, which
is exactly why ownership is recorded: guessing the name no longer gets you a write.

## Rollout order — this matters

Publishing these rules is instant and global. **A console that cannot
authenticate stops being able to publish the moment they go live**, and every
show running on an older build loses its remote viewer mid-show.

So the order is:

1. **Set `FIREBASE_API_KEY`** in `src/index.html` (Firebase console → Project
   settings → General → Web API key). It is a public project identifier, not a
   secret. Until it is set, the console authenticates with nothing and behaves
   exactly as it does today.
2. **Enable Anonymous sign-in**: Firebase console → Authentication → Sign-in
   method → Anonymous.
3. **Deploy the page.** The console page is fetched from Vercel at every app
   launch, so installed copies pick this up on their next start — no installer
   needed. Give it long enough that every machine you care about has launched.
4. **Check that shows are recording owners.** In the database, live shows under
   `/shows/$key` should now have an `owner` child. If some do not, their console
   has not updated yet. Do not go on until the ones that matter have.
5. **Only then publish these rules**, and not during a show week.

## Still to decide

- **Existing shows have no `owner`.** The rules let the first signed-in console
  claim an unowned show, which is what makes step 4 work — but it also means an
  unowned show left in the database can be claimed by anyone. Delete old show
  nodes once their events are over.
- **App Check cannot be turned on as things stand.** Web App Check needs the
  reCAPTCHA script from Google at runtime, and both pages are built under a rule
  that forbids loading anything from the internet, because shows run offline.
  Turning it on means making an exception for the share feature. The rules above
  are what actually stop a hijacked show; App Check only raises the cost of
  automated abuse.

## Testing before you publish

Use the Firebase console's **Rules Playground** against a real show key:

| Simulated | Expect |
| --- | --- |
| Read `/shows/<key>/state`, unauthenticated | allow |
| Read `/shows`, unauthenticated | deny |
| Write `/shows/<key>/state`, unauthenticated | deny |
| Write `/shows/<key>/state`, authenticated as the recorded `owner` | allow |
| Write `/shows/<key>/state`, authenticated as any other uid | deny |
| Write `/shows/<key>/owner`, authenticated as another uid | deny |
