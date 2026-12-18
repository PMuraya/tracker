#
# Pay assignments whether or not they are finished.
#
# Until now an assignment had to be ticked finished (its end_date set) before
# a supervisor could pay it. Paying and finishing are now independent: every
# assignment with a fee that is not yet paid is due, e.g., an unfinished
# "Uphill Venture" with a fee of 500 now appears under Payments due.
#
# Run it on a tracker database after 2026_12_02_payment.sql, e.g.,
#   mysql tracker_current < 2026_12_18_pay_unfinished.sql
# It may be run again: it only replaces the view.
#

#
# What is due: every assignment with a fee, not yet paid, with the intern of
# its root, e.g., "Uphill Venture | 500 | 9999-12-31 | Joe"
create or replace view payment_due as
with recursive lineage (assignment, root) as (
    #
    # A root is its own root...
    select assignment, assignment
    from assignment
    where parent is null
    union all
    #
    # ...and a child has its parent's root
    select child.assignment, lineage.root
    from assignment as child
        join lineage on child.parent = lineage.assignment
)
select
    assignment.assignment,
    assignment.name,
    assignment.amount,
    assignment.end_date,
    intern.intern,
    intern.name as intern_name
from
    assignment
    join lineage on lineage.assignment = assignment.assignment
    left join workplan on workplan.assignment = lineage.root
    left join intern on intern.intern = workplan.intern
where
    assignment.amount > 0
    and assignment.payment is null;

#
# Undo (not run): rerun step 5 of 2026_12_02_payment.sql, which adds back
#   and assignment.end_date <> '9999-12-31'
# to the view's where clause.
