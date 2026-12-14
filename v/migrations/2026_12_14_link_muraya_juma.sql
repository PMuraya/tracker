#
# Link the roots Muraya and Juma, made on the live site on 10 and 11 Dec 2026,
# to their interns: Muraya to Peter Muraya, and Juma to a new intern "Juma" on
# the existing login "juma" (Immanuel Juma), as the user confirmed (14 Dec 2026).
#
# Why: the intern of a root is paid for the paid assignments below it, and
# these roots were made before the tracker asked for one. The workplan script
# cannot link them: "Muraya" is not Peter Muraya's first name, and no intern
# was called Juma.
#
# Everything is matched by name, and nothing exists twice, so it may be run
# again. The intern Juma is made only if the root Juma is still unlinked.
#
# Run it on a tracker database, e.g.,
#   mysql tracker_current < 2026_12_14_link_muraya_juma.sql
#

#
# Link the root Muraya to the intern Peter Muraya, unless it is linked already
insert into workplan (intern, assignment)
select
    intern.intern,
    root.assignment
from
    assignment as root
    join intern on intern.name = 'Peter Muraya'
where
    root.parent is null
    and root.name = 'Muraya'
    and not exists (
        select 1 from workplan where workplan.assignment = root.assignment
    );

#
# Make the intern Juma on the login juma, if the root Juma is unlinked and no
# intern of that name exists
insert into intern (name, user)
select
    'Juma',
    user.user
from
    mutall_users.user as user
where
    user.name = 'juma'
    and not exists (select 1 from intern where intern.name = 'Juma')
    and exists (
        select 1 from assignment as root
        where root.parent is null
            and root.name = 'Juma'
            and not exists (
                select 1 from workplan where workplan.assignment = root.assignment
            )
    );

#
# Link the root Juma to the intern Juma, unless it is linked already
insert into workplan (intern, assignment)
select
    intern.intern,
    root.assignment
from
    assignment as root
    join intern on intern.name = 'Juma'
where
    root.parent is null
    and root.name = 'Juma'
    and not exists (
        select 1 from workplan where workplan.assignment = root.assignment
    );

#
# Report every root with its intern and login; an unlinked root shows none
select
    root.assignment,
    root.name as root,
    ifnull(intern.name, '(no intern)') as intern,
    intern.user,
    user.name as login
from
    assignment as root
    left join workplan on workplan.assignment = root.assignment
    left join intern on intern.intern = workplan.intern
    left join mutall_users.user as user on user.user = intern.user
where
    root.parent is null
order by
    root.name;
