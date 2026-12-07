# FTB warning on save: HAR analysis (2026-12-07)

## Source

- `~/sf_vbox_transfer/` was empty when read. The four HARs are in `~/src/tecli/` (untracked), mtime 2026-12-07 16:34:
  `te.leidos.com.har`, `te.leidos.com.1.har`, `te.leidos.com.2.har`, `te.leidos.com.3.har`.
- All four hold the same three MasterServlet requests (22:29:09, 22:29:13, 22:29:16 UTC). The rest are 30 s heartbeats (145-byte posts, 95-byte text replies). The files differ only in how many heartbeats they kept.
- Session ids below are replaced by `<REDACTED>`. No cookie or header values were read or copied.

## Request sequence

| # | Time (UTC) | Commands | Result |
|---|------------|----------|--------|
| 0 | 22:29:09 | 205 PUT K1 (DAY1_HRS = 10.5) + 208 DAY1_HRS + 204 refresh + 507 | cell edit, OK |
| 1 | 22:29:13 | 205 PUT K0 + 205 PUT K1 + **206 `G=false` C=0 U=true K=0 V=true** + 204 x6 + 507 | 206 rescd **-1**, FTB warning |
| 2 | 22:29:16 | **206 `G=true` C=0 U=true K=0 V=true** + 204 x6 + 507, no PUT, every objId/editFlag/rowNumber/data slot empty | 206 rescd **0**, all `<OK>` |

Request 1 is the same batch `_buildSaveBatch()` sends today (parent editFlag 18 in the browser, 65562 in tecli for the active week).

Request 2 is the acknowledge step: the user confirmed the warning dialog (3 s gap) and the browser resent only the 206 with `G=true`. The PUT data from request 1 was held by the server and committed by request 2.

### Request 2 body (redacted, URL-decoded delimiters shown as escapes)

```
sid=<REDACTED>&cmd=206ATMMTIMESHEETC\x05DGtrueP\x07C0P\x07UtrueP\x07K0P\x07VtrueP\x07C\x05K\x01
204ATMMTIMESHEETC\x05D$rsType$N\x08MP\x07RABSP\x07S0P\x07E20P\x07K0P\x07C0P\x07VtrueP\x07$nonDBSize$N\x081P\x07$nonDBStart$N\x080P\x07C\x05K\x01
204 ... K0 S-59999 E-59979 / K0 R=S&C S0 E20 / K1 S0 E63 X0 / K1 S-59999 E-59936 X0 / K1 R=S&C S0 E63 X0 ...
507ATMMTIMESHEETC\x05DVtrueP\x07C\x05K\x01
&objId=K\x01 x8 &editFlag=K\x01 x8 &rowNumber=K\x01 x8 &data=K\x01 x8
```

## Warning response (request 1)

Frames: `206 K0`, `204 K0 0..20`, `204 K0 -59999`, `204 K1 0..63`, `204 K1 -59999`, `507`. rescds `-1,1,0,1,0,0`.

Error slot of the 206 frame:

```
[["\n[2026-12-13] - Warning - You will need to use or reverse your remaining Flexible Time Bank hours prior to signing your final timesheet of the fiscal year: 01/01/2027.",
  ["TMMTIMESHEET","0","TMMTS","17028","-1","EN","-60000","null","2",".0","17028.TMMTS","null",false,false,-60000]]]
```

Today `checkRescds()` is true and `checkErrors()` returns this text, so `save()` throws `Save error: ...` and never sends the `G=true` step. Nothing is stored.

## Warning versus error: the classifier

Message detail tuples in `captured/`:

| Message | detail[5] | detail[6] | detail[7] (field) | **detail[8]** | Source |
|---------|-----------|-----------|-------------------|---------------|--------|
| FTB warning | EN | -60000 | null | **2** | this HAR, 206 |
| Explanation or Reject Reason is required. | EN | 1 | EXPLANATION_TEXT | **3** | captured/prev-period-edit/017, 206 |
| `!!EMPTY_MSS!!` | EN | 30 | null | **1** | sign-bisect logs, 300 frame with rescd 0 |

detail[8] reads as a severity: 1 informational, 2 warning, 3 error. The warning text itself says "Warning". Only two 206 samples exist, so "3 = error" is inferred from one capture.

## Did the browser save store the hours?

Yes. Request 2's reply (after the ack):

- K1 line 0 (the week's only charge line): rowFlag 2 (dirty) after request 1, **0** (clean, committed) after request 2. 10.5 shows in col 26 (DAY1_HRS) and in the saved-value columns 61, 96, 97.
- K0 week 0 (end 2026-12-13): rowFlag 65626 after request 1, **0** after request 2. Status `O` (Open, unsigned). Day 2026-12-07 totals 10.5 in cols 195/197 and the saved-total cols 202/204, 630/632/633/635.
- Other days stay 0. So the browser stored **10.5 h on Mon 2026-12-07, line 0**, week still Open.

## Not captured

- A sign of this week. The warning names signing the final week of the fiscal year, so `sign()`'s own 206 may hit it too.
- A revision-explanation save (K2) that also gets the warning.
