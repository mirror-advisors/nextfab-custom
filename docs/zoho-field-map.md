# Zoho CRM field map

How the app's records map onto Zoho CRM fields. **Zoho is the master** for Leads, Members and Groups; the app keeps a synced copy. Sign-up agreements stay in the app, and their outcome is written onto the member's Zoho record.

This repo is public, so this page only lists what the code needs. The internal version (org setup, sandboxes, automations, open questions and picklist values) is kept privately; ask Tyron for access.

Field API names are read from Zoho. To refresh them, run `node --env-file=.env.local scripts/zoho-fields.mjs`, which writes `.data/zoho-fields/*.csv` (git-ignored).

**Writes**: who changes the value after go-live. **App** means the sign-up form or staff console sets it and Zoho receives it. **Zoho** means Zoho or a connected system sets it and the app only reads it. **Both** means the latest change wins.

## Members → `Contacts`

| App column | Zoho API name | Writes |
|---|---|---|
| first_name, last_name, preferred_name | `First_Name`, `Last_Name` (required), `Preferred_Name` | Both |
| email, phone, dob | `Email` (duplicate check), `Phone`, `Date_of_Birth` | Both / App |
| group_id | `Account_Name` (lookup → Accounts) | Both |
| membership_status | `Membership_Status` | Zoho (derived from the Subscriptions module; the app writes Subscription records instead) |
| membership_type | `MembersType` | App (values mapped to Zoho's list) |
| membership_start_date, orientation_date | `Membership_Start_Date`, `New_Member_Orientation_Completion_Date` | App / Both |
| member_owner | `Owner` (a Zoho user) | Both |
| ec_first_name, ec_last_name, ec_phone | `Emergency_Contact_First_Name`, `Emergency_Contact_Last_Name`, `Emergency_Contact_Phone_Number` | App |
| address_line1, city, state, zip, country | `Address_1_Street_Address`, `Address_1_City`, `Address_1_State_Province`, `Address_1_Zip_Postal_Code`, `Address_1_Country_Region` | App (state and country are picklists of full names) |
| business_name, business_website, business_social | `Business_Name`, `Business_Website`, `Business_Social_Handles` | App |
| mmid, badge_number | `MM3_ID`, `Badge_Number` (also `Member_Number_PKID`) | Zoho |
| access_level, last_visit | `Access_Level`, `Last_time_in_the_studio` | Zoho |
| eoc_rating | `SSS_Rating` (integer, computed in Zoho) | Zoho |
| coi_end_date, COI file | `COI_End_Date`, `Certificate_of_Insurance` | Both / App |
| training dates | `Hazardous_Materials_Training_Completion_Date`, `Compressed_Gas_Training_Completion_Date`, `Paint_Booth_Safety_Training_Completion_Date` | Both |
| access24_status, access24_response_date, access24_onboarding_date | `Hour_Access_Status`, `Hour_Access_Form_Submission_Date`, `Hour_Access_Onboarding_Completion_Date` | Both / App |
| lead_source, lead_date, tour_date, tour_guide, referred_by | `Lead_Source`, `Lead_Date`, `Tour_Date`, `Tour_Guide` (user), `Referred_By` (→ Contacts) | Both |
| stripe_customer_id | `Stripe_ID` | App |
| bio | `Member_Bio` | Both |
| sign-up add-ons | `Hour_Access`, `Credit_Bundle`, `Shipping_Purchasing`, `Adobe_Software`, `Apply_for_discounted_membership`, `Coupons`, `Coupon_ID`, `Maker_Series_Course_Name` | App |
| signups.signed_at, console link | `Agreement_Signed_At`, `Agreement_Link` | App (new fields; sandbox only so far) |
| id | `App_Record_ID` (text; members match on Email, which is unique in Zoho, because Contacts allow only 3 unique fields) | App (new field; sandbox only so far) |

## Subscriptions → `Subscriptions`

One record per Stripe subscription item: `Name`, `Members_Name` (→ Contacts), `Product` (→ Products, which carry `Stripe_Product_ID`), `Status`, `Stripe_ID`, `Stripe_Price_ID`, `Stripe_Subscription_Item_ID`, `Quantity`, `Actual_Amount`.

## Leads → `Leads`

| App column | Zoho API name | Writes |
|---|---|---|
| first_name, last_name, email, phone, preferred_name, dob | `First_Name`, `Last_Name`, `Email` (duplicate check), `Phone`, `Preferred_Name`, `Date_of_Birth` | Both |
| lead_status, lead_source, lead_type | `Lead_Status`, `Lead_Source`, `Lead_Type` (values mapped to Zoho's lists) | Both |
| lead_date, tour_date, tour_guide, referred_by, lead_owner | `Google_Ads` (labelled "Lead Date"), `Tour_Date`, `User_1` (labelled "Tour Guide"), `Referred_By`, `Owner` | Both |
| ec_*, business_* | `Emergency_Contact_*`, `Business_*` | Both |
| address | `Street`, `City`, `State`, `Zip_Code`, `Country` | Both |
| lead_visits | `Vis` subform | Both |
| converted_at, converted_member_id | `Converted_Date_Time`, `Converted_Contact` (via Zoho's Convert Lead API) | App |
| id | `App_Record_ID` (unique; duplicate check, then Email) | App (new field; sandbox only so far) |

## Groups → `Accounts`

| App column | Zoho API name | Writes |
|---|---|---|
| id | `App_Record_ID` (unique; the duplicate check for upserts) | App (new field; sandbox only so far) |
| name | `Account_Name` (required) | Both |
| group_code | `Group_Id` (autonumber) | Zoho |
| is_subtenant | `Account_Type` = "Subtenant" | Both |
| contact_member_id | `Billing_Contact` (labelled "Group Leader", → Contacts) | Both |

## Kept in the app only

Sign-up agreements, uploaded files, junior members, 24-hour access requests and safety calls (results are written to the member), member requests, staff, audit log, inbox, AI notes, portal sign-in codes and the website banner.

## API behaviour to rely on

- Upsert matches on the duplicate-check fields **and** on any unique field, so a retried save updates the same record.
- Picklists are written and read as their **labels** (e.g. "Active", "Active (Policy Holder)"), which is what existing records hold. Some fields store placeholder values like "Option 1" behind those labels; don't write those.
- Writes send `trigger: []` unless `ZOHO_TRIGGERS` says otherwise, so Zoho automations don't run on the app's writes.
- Zoho accepts picklist values that aren't on its list. The app must map its own values.
- COQL escapes a quote by doubling it; a backslash is an ordinary character (`coqlValue`).

## Sync (`src/lib/zoho-sync.ts`, on with `ZOHO_SYNC=1`)

- **App → Zoho:** every save is sent after the response, with only the changed fields and never empty values. Failures show on the record's Zoho CRM card (Retry) and are retried by the catch-up. Groups are sent before their members, so the member's group link can be set.
- **Zoho → App:** Zoho workflow rules call `POST /api/zoho/webhook` with the module and record ID. The app reads the record and writes its copy without sending it back. `GET /api/zoho/sync` (cron) pulls anything modified since the last run.
- **Not synced yet:** membership status (derived in Zoho from Subscriptions), user lookups (owner, tour guide, referred by), photos, notes and deletions.
- **Group plan:** sent to Zoho as "Collaborator". Coming back, "Collaborator" becomes the app's "Group" plan only for members linked to a group account.
- **Loops:** the app's own writes don't fire the sync rules while `trigger` is empty. If Zoho automations are turned on for app writes, the sync rules must skip the integration user's edits.
- **Access token:** shared by all server instances through the `zoho_token` table (see `src/lib/zoho.ts`).
