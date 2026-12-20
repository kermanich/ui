# What the console does not do yet (builds 2 to 4)

- **Plans of pull requests** show only what this installation planned, and have been seen in a browser only with made-up answers: there is no GitHub here.
- **Giving and taking roles, approvers.** The pages show one's own roles and explain what they do not allow. Changing them is `kermanich role` and `kermanich approver`.
- **Importing a cloud account.** `kermanich import` writes files into a working copy; a browser has none. The page says so.
- **Which objects were imported** is not marked: the core does not tell it. The page shows how many objects an account has.
- **Drift names an object without its namespace.** The page only links it when one object has that name. The protocol should carry the namespace.
- **Labels of machines** can be given when a machine is added and are shown. Changing them is `kermanich node label`.
- **The end of a drain** is not in the answer of the core, so the page cannot count down to it.
- **Numbers of a version that is going back** are not shown: the core starts a new window then. The number that ended it is in the reason.
- **A refused connection** is answered when somebody asks about it. Connections that were refused in reality are not listed: nodes do not report them.
- **Who may approve** is compared by namespace in the page only to explain. The core checks it.
