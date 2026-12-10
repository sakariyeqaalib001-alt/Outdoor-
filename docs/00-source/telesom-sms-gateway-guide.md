> **Kept for reference (owner request, 10 Dec 2026).** Copy of the public gist "Telesom SMS Gateway Integration Guide": https://gist.github.com/zakaria-ibr/a3e18fe5911671875c836c1d0ea53a72 (last updated 20 Oct 2026). It holds no real credentials, only placeholders. Real Telesom values live only in `.env.local` or the host's environment settings — see `docs/06-operations/auth.md` §6.
>
> **Difference from this system (T-20, confirmed live on 20 Oct 2026):** the system's sender (`src/server/sms/telesom.ts`) uses the plain message text, with normal spaces, in both the hash and the request. Pre-encoding spaces as `%20`, as this guide suggests, made Telesom answer "Wrong Hashkey". Keep the system as it is.

---

# Telesom SMS Gateway Integration Guide

Notes from integrating the Telesom SMS Gateway into a PHP project. This covers the request format, how to build the hash key, and a few issues I ran into along the way. Parameter names and the hash format come from Telesom; you'll need your own credentials from them before any of this works.

## Endpoint

```
POST https://sms.mytelesom.com/index.php/Gway/sendsms/
Content-Type: application/x-www-form-urlencoded
```

Only `POST` is supported.

## Parameters

| Parameter  | Description                                            |
|------------|--------------------------------------------------------|
| `username` | Your gateway username (issued by Telesom)              |
| `password` | Your gateway password (issued by Telesom)              |
| `to`       | Recipient number in MSISDN format, e.g. `252630000000` |
| `msg`      | Message text, with spaces replaced by `%20`            |
| `from`     | Your sender ID or shortcode (issued by Telesom)        |
| `date`     | Today's date as `dd/MM/yyyy`                           |
| `key`      | Uppercase MD5 hash of the request (see below)          |

All fields are required, and the names are case-sensitive.

## Building the hash key

The `key` is an MD5 hash of the request values joined with `|`, followed by the secret key Telesom gives you:

```
MD5(username|password|to|msg|from|date|secretkey)
```

Two things to get right:

1. Use the **encoded** `msg` (with `%20` in place of spaces), the same value you send in the request.
2. Convert the result to **uppercase**.

If either of these is off, the gateway rejects the request.

## PHP example

```php
<?php

$username  = 'your_username';
$password  = 'your_password';
$secretKey = 'your_secret_key';
$from      = 'YOUR_SENDER_ID';

$to   = '252630000000';
$msg  = str_replace(' ', '%20', 'Hello from the gateway');
$date = date('d/m/Y');

$key = strtoupper(md5("$username|$password|$to|$msg|$from|$date|$secretKey"));

$ch = curl_init('https://sms.mytelesom.com/index.php/Gway/sendsms/');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_POSTFIELDS     => http_build_query([
        'username' => $username,
        'password' => $password,
        'to'       => $to,
        'msg'      => $msg,
        'from'     => $from,
        'date'     => $date,
        'key'      => $key,
    ]),
    CURLOPT_RETURNTRANSFER => true,
]);

$response = curl_exec($ch);
curl_close($ch);

echo $response;
```

## Responses

Success:

```json
{
  "status": "success",
  "msg": "Message delivered"
}
```

Error:

```json
{
  "status": "error",
  "msg": "message is required"
}
```

## Things that tripped me up

- **The field is `msg`, not `message`.** Sending `message` returns `"message is required"`, which is confusing because the error text uses the other name.
- **The hash must use the same `msg` you send.** If you encode the message for the request but hash the plain text (or the other way round), the key won't match.
- **The date has to be today's date** in `dd/MM/yyyy`. In PHP that's `date('d/m/Y')`.
- **Sender IDs with spaces:** if yours contains a space, check with Telesom how they expect it to be sent, since the hash has to match exactly.

## Getting credentials

Your username, password, secret key, and sender ID all come from Telesom. Contact their technical support team to request access.