---
title: Website Change Logger — Verified End-to-End Test
description: A temporary file proving the logger records previous and new values separately.
slug: change-logger-test
---

# Website Change Logger test page

This file exists only to verify that the Website Change Logger records field
level changes with the previous and new values in separate columns.

It is outside `templates/`, so the site builder never reads it and no generated
website is affected. It is deleted again at the end of the test.
