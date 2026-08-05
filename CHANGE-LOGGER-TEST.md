---
title: Website Change Logger — End-to-End Test
description: A temporary file used to prove the change logger records real values.
slug: change-logger-test
---

# Website Change Logger test page

This file exists only to verify that the Website Change Logger records field
level changes with the previous and new values in separate columns.

It is outside `templates/`, so the site builder never reads it and no generated
website is affected. It is deleted again at the end of the test.
