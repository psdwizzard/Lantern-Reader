# Draft: email to Kyutai (Kenneth to review and send)

**To:** Kyutai (contact via kyutai.org or the Hugging Face org page)
**Subject:** Free reading tool for dyslexic readers built on Pocket TTS: question about distributing the weights

Hi Kyutai team,

I'm building **Lantern Reader**, a free, open-source (MIT) read-aloud tool for people with dyslexia and other reading difficulties. It's a Chrome extension plus a small app that runs Pocket TTS entirely on the user's own computer. There are no accounts, no cloud and no subscription. Pocket TTS made this possible: it's fast enough on an ordinary laptop CPU that a kid on a cheap school computer gets natural speech instantly.

Some personal context: I work in AI, but I didn't learn to read until I was 12, and my family couldn't afford the reading tools of the time. This is the tool I wish I'd had, and it will stay free.

My question is about installation. Our users are parents, teachers and struggling readers, and most of them have never heard of Hugging Face. Right now our installer has to walk each of them through creating a Hugging Face account and accepting your terms before the voice-cloning model can download. For this audience, that one step is where many people give up.

Would you be open to either of the following?
1. We host a mirror of the `kyutai/pocket-tts` weights (CC-BY-4.0, with full attribution). Our installer would show your prohibited-use terms and require the user to agree to them, in plain language, before anything downloads.
2. Or any other route you'd prefer that lets a non-technical user get set up without a separate account.

Either way, we credit Kyutai prominently in the app, on the website and in the installer. We also include your consent rules in the "add a voice" flow: a voice can only be cloned with the speaker's permission, and never to deceive or impersonate.

Thank you for releasing Pocket TTS openly. It's going to help a lot of people read.

Best,
Kenneth Loebenberg
[website link once live] · [GitHub link]
