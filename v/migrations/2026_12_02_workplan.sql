#
# Link the root assignments to their interns, through workplan, as far as their
# names allow, e.g., the root "Joy" to the intern "Joy Muthoni Njoroge".
#
# Why: a root assignment belongs to an intern, and the intern of a paid
# assignment's root is the one paid (see 2026_12_02_payment.sql).
#
# A root with no workplan row is matched, ignoring case and spaces:
#   1. to the one intern whose full name equals the root's name, e.g., "Divan";
#   2. otherwise, to the one intern whose first name equals it, e.g., "Ian" to
#      "Ian Waweru Kariuki".
# A root matching no intern, or several, is left unlinked; the report at the end
# lists them. Existing workplan rows are kept, so it may be run again.
#
# Run it on a tracker database, e.g.,
#   mysql tracker_current < 2026_12_02_workplan.sql
#

#
# Links the names cannot show, confirmed by the user (2 Dec 2026): the root
# "Muli" belongs to the intern "Palstau" (email mulipalstau...). Only a root
# that has no workplan row yet is linked
insert into workplan (intern, assignment)
select
    intern.intern,
    root.assignment
from
    assignment as root
    join intern on intern.name = 'Palstau'
where
    root.parent is null
    and root.name = 'Muli'
    and not exists (
        select 1 from workplan where workplan.assignment = root.assignment
    );

#
# Link each unlinked root to its one matching intern, if any
insert into workplan (intern, assignment)
select
    matched.intern,
    matched.assignment
from
    (
        select
            root.assignment,
            coalesce(
                #
                # The one intern of the same full name, if exactly one
                (
                    select min(intern.intern)
                    from intern
                    where lower(replace(intern.name, ' ', '')) = lower(replace(root.name, ' ', ''))
                    having count(*) = 1
                ),
                #
                # Otherwise the one intern of the same first name, if exactly one
                (
                    select min(intern.intern)
                    from intern
                    where lower(substring_index(trim(intern.name), ' ', 1)) = lower(trim(root.name))
                    having count(*) = 1
                )
            ) as intern
        from
            assignment as root
        where
            root.parent is null
            and not exists (
                select 1 from workplan where workplan.assignment = root.assignment
            )
    ) as matched
where
    matched.intern is not null;

#
# Report every root: its intern, or why it is unlinked
select
    root.assignment,
    root.name as root,
    coalesce(
        intern.name,
        case
            when exists (
                select 1 from intern as other
                where lower(substring_index(trim(other.name), ' ', 1)) = lower(trim(root.name))
            )
            then 'unlinked: several interns match'
            else 'unlinked: no intern of that name'
        end
    ) as intern
from
    assignment as root
    left join workplan on workplan.assignment = root.assignment
    left join intern on intern.intern = workplan.intern
where
    root.parent is null
order by
    intern.name is null,
    root.name;
